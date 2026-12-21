//! Operation history — the app layer. `acc_core::oplog` knows how to write an entry; this module
//! knows *when*: every state-changing operation is run through [`track`] / [`track_sync`] at the
//! **outer** layer (the `#[tauri::command]` wrapper for the desktop, the `AppHost` method for a
//! LAN-web phone, the SSE sink for the server's remote power, the worker's send for the scheduler).
//!
//! * **Outer layers only.** The functions both layers share (`motion_control`, `power_ctrl`,
//!   `stop_all` ...) record nothing, so 전체 정지 is one entry, not one per device, and a scheduler
//!   job is not mistaken for something an operator did. [`census`] pins this: every command in
//!   `generate_handler!` and every `Host` method of `AppHost` is classified.
//! * **One op span.** [`track`] opens `op{op_id, actor}` around the work, so the `acc::comm` lines the
//!   work causes and the `acc::op` summary the history writes carry the same prefix and can be
//!   grepped together. The work runs on the caller's task (`run_blocking` is `block_in_place`), so
//!   the span stays entered; code that moves work to the blocking pool or a spawned task must carry it
//!   over with [`with_current_span`] / `Instrument`.
//! * **Never fails the operation.** Building the entry is wrapped in `catch_unwind`, and
//!   `OpLog::record` itself only logs a write error.
//! * **No secrets.** Entries come from the typed builders of `acc_core::oplog`. Error text of a
//!   secret command goes through [`code_only`], which drops the message.

use std::future::Future;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::path::Path;
use std::time::Instant;

pub use acc_core::oplog::{
    FileOp, FileRef, MotionKind, OpAction, OpActor, OpEntry, OpFilter, OpOutcome, SecretChange,
    SettingChange, SettingValue,
};
use acc_core::oplog::{LanWebClient, OpLog, OpRole, FILE_NAME};
use acc_lan_web::host::{Actor, CommandError};
use acc_lan_web::Role;
use tauri::State;
use tracing::{Instrument, Span};

use crate::state::AppState;

#[cfg(test)]
mod census;

/// The history file under `logs/`, next to `acc.log`.
pub(crate) fn open(data_dir: &Path) -> OpLog {
    OpLog::new(crate::logging::app_log_dir(data_dir).join(FILE_NAME))
}

/// Writes `entry` now. Use [`track`] when there is work to wrap; this is for an outcome that is only
/// known somewhere else.
pub fn record(state: &AppState, entry: OpEntry) {
    state.op_log.record(entry);
}

/// `op{op_id=… actor=…}`: the span every line of one operation is written under.
pub fn op_span(op_id: &str, actor: &OpActor) -> Span {
    tracing::info_span!("op", op_id = %op_id, actor = %actor.tag())
}

/// Runs `work` under an op span and, when it is done, records what `entry` makes of its result
/// (`None` records nothing: a dropped or refused command that never touched anything). The entry
/// gets this call's actor, op id and elapsed milliseconds; `entry` only supplies the action, the
/// targets and the outcome.
pub async fn track<T, E>(
    state: &AppState,
    actor: OpActor,
    work: impl Future<Output = T>,
    entry: impl FnOnce(&T) -> E,
) -> T
where
    E: Into<Option<OpEntry>>,
{
    let op_id = state.op_log.next_op_id();
    let span = op_span(&op_id, &actor);
    let started = Instant::now();
    let result = work.instrument(span.clone()).await;
    finish(state, &span, actor, op_id, started, build(&result, entry));
    result
}

/// [`track`] for a synchronous command.
pub fn track_sync<T, E>(
    state: &AppState,
    actor: OpActor,
    work: impl FnOnce() -> T,
    entry: impl FnOnce(&T) -> E,
) -> T
where
    E: Into<Option<OpEntry>>,
{
    let op_id = state.op_log.next_op_id();
    let span = op_span(&op_id, &actor);
    let started = Instant::now();
    let result = span.in_scope(work);
    finish(state, &span, actor, op_id, started, build(&result, entry));
    result
}

fn build<T, E: Into<Option<OpEntry>>>(result: &T, entry: impl FnOnce(&T) -> E) -> Option<OpEntry> {
    // A bug in an entry closure must cost the history line, never the operation.
    catch_unwind(AssertUnwindSafe(|| entry(result).into())).unwrap_or(None)
}

fn finish(
    state: &AppState,
    span: &Span,
    actor: OpActor,
    op_id: String,
    started: Instant,
    entry: Option<OpEntry>,
) {
    let Some(entry) = entry else { return };
    let ms = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX);
    let entry = entry.actor(actor).op_id(op_id).ms(ms);
    span.in_scope(|| state.op_log.record(entry));
}

/// Carries the current op span onto another thread (the blocking pool). `block_in_place` needs
/// nothing, but a job handed to the blocking pool starts with no span at all.
pub fn with_current_span<R>(job: impl FnOnce() -> R) -> impl FnOnce() -> R {
    let span = Span::current();
    move || span.in_scope(job)
}

// ── outcomes ─────────────────────────────────────────────────────────────

/// What `result` says about the operation: its error, or whatever `judge` makes of the value
/// (many commands answer `Ok` with a `success: false` DTO).
pub fn outcome<T>(result: &Result<T, String>, judge: impl FnOnce(&T) -> OpOutcome) -> OpOutcome {
    match result {
        Ok(value) => judge(value),
        Err(message) => error_from_message(message),
    }
}

/// `Ok` for a `Result<_, String>` that carries nothing to judge.
pub fn plain<T>(result: &Result<T, String>) -> OpOutcome {
    outcome(result, |_| OpOutcome::Ok)
}

/// The same, for a secret command: the error keeps its code but loses its text.
pub fn code_only<T>(result: &Result<T, String>) -> OpOutcome {
    match plain(result) {
        OpOutcome::Error { code, .. } => OpOutcome::error(code, "redacted"),
        other => other,
    }
}

/// An error outcome when `failed`, else ok.
pub fn failed_if(failed: bool, code: &str, message: &str) -> OpOutcome {
    if failed {
        OpOutcome::error(code, message)
    } else {
        OpOutcome::Ok
    }
}

/// `[code] English text` (`MessageCode::error`) keeps its code; the connection refusal gets
/// `not_connected`; anything else is `failed`.
pub fn error_from_message(message: &str) -> OpOutcome {
    if message == crate::commands::device::NOT_CONNECTED {
        return OpOutcome::error("not_connected", message);
    }
    if let Some((code, text)) = message
        .strip_prefix('[')
        .and_then(|rest| rest.split_once("] "))
    {
        let plausible = !code.is_empty()
            && code.len() <= 64
            && code
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'));
        if plausible {
            return OpOutcome::error(code, text);
        }
    }
    OpOutcome::error("failed", message)
}

/// A file transfer's end: the user's cancel, an outcome code, or success.
pub fn transfer_outcome(
    success: bool,
    cancelled: bool,
    outcome: Option<&str>,
    detail: &str,
) -> OpOutcome {
    if cancelled {
        OpOutcome::Cancelled
    } else {
        failed_if(!success, outcome.unwrap_or("failed"), detail)
    }
}

/// A send to several devices: ok when every one took it, `partial` when some did, `all_failed` when none.
pub fn batch(successes: impl IntoIterator<Item = bool>) -> OpOutcome {
    let (mut total, mut failed) = (0_usize, 0_usize);
    for success in successes {
        total += 1;
        failed += usize::from(!success);
    }
    match (failed, total) {
        (0, _) => OpOutcome::Ok,
        (failed, total) if failed == total => {
            OpOutcome::error("all_failed", format!("{failed} of {total} devices failed."))
        }
        (failed, total) => {
            OpOutcome::error("partial", format!("{failed} of {total} devices failed."))
        }
    }
}

/// A LAN-web command's refusal.
pub fn lan_error(error: &CommandError) -> OpOutcome {
    match error {
        CommandError::NotConnected => OpOutcome::error("not_connected", error.to_string()),
        CommandError::NotFound => OpOutcome::error("not_found", error.to_string()),
        CommandError::Device(message) => error_from_message(message),
    }
}

/// [`lan_error`] over a result.
pub fn lan_outcome<T>(
    result: &Result<T, CommandError>,
    judge: impl FnOnce(&T) -> OpOutcome,
) -> OpOutcome {
    match result {
        Ok(value) => judge(value),
        Err(error) => lan_error(error),
    }
}

// ── targets ──────────────────────────────────────────────────────────────

/// The device ids an entry names: 1..=254 only (a host / broadcast / out-of-range id names no device).
pub fn target(device_id: i32) -> Vec<u8> {
    u8::try_from(device_id)
        .ok()
        .filter(|id| (1..=254).contains(id))
        .into_iter()
        .collect()
}

/// The ids from `first` to `last` (either order) that name a device.
pub fn range(first: i32, last: i32) -> Vec<u8> {
    (first.min(last)..=first.max(last))
        .flat_map(target)
        .collect()
}

/// [`target`] for several ids.
pub fn targets(device_ids: &[i32]) -> Vec<u8> {
    device_ids.iter().flat_map(|id| target(*id)).collect()
}

/// A byte for an entry builder that takes one (scan range ends, a motor id).
pub fn byte(value: i32) -> u8 {
    u8::try_from(value.clamp(0, i32::from(u8::MAX))).unwrap_or(0)
}

/// A date-override action on the override `id` (an edit that was refused has none yet).
pub fn date_override_entry(action: OpAction, id: Option<&str>) -> OpEntry {
    match id {
        Some(id) => OpEntry::date_override(action, id),
        None => OpEntry::bare(action, &[]),
    }
}

/// `value` as its static spelling when it is one of `choices`, for `SettingValue::Choice`.
pub fn known(value: &str, choices: &[&'static str]) -> Option<&'static str> {
    choices
        .iter()
        .copied()
        .find(|choice| choice.eq_ignore_ascii_case(value))
}

/// The motion entry for the command name the desktop and the phone both use (`Play`, `Pause`, `Stop`,
/// `RepeatPlay`, `Seek`); `None` for a name no motion command has.
pub fn motion_entry(action: &str, devices: &[u8]) -> Option<OpEntry> {
    let kind = match action {
        "Play" => MotionKind::Play,
        "Pause" => MotionKind::Pause,
        "Stop" => MotionKind::Stop,
        "RepeatPlay" => MotionKind::Repeat,
        "Seek" => MotionKind::Seek,
        _ => return None,
    };
    Some(OpEntry::motion(kind, devices))
}

// ── LAN-web actors ───────────────────────────────────────────────────────

/// `acc-lan-web`'s actor as the history writes it. `ip` is the session's client address, which the
/// `Actor` itself does not carry (`None`: the session is gone, written as `unknown`).
pub fn lan_actor(actor: &Actor, ip: Option<String>) -> OpActor {
    match actor {
        Actor::Pc => OpActor::Desktop,
        Actor::Web {
            role,
            label,
            session_id,
        } => OpActor::LanWeb(LanWebClient {
            role: match role {
                Role::Admin => OpRole::Admin,
                Role::Staff => OpRole::Staff,
            },
            label: label.clone(),
            session: session_id.clone(),
            ip: ip.unwrap_or_else(|| "unknown".to_owned()),
        }),
    }
}

// ── the front end's own clicks ───────────────────────────────────────────

/// The clicks that reach no other command (decision 6-A). Everything else is recorded by the command
/// it calls: saved-list 되돌리기 by `saved_devices_save` / `saved_devices_clear` (`origin`), the
/// language switch by `settings_patch`. `app/src/ipc/opLog.ts` lists the same names.
const UI_ACTIONS: [OpAction; 2] = [OpAction::UiDashboardUnlock, OpAction::UiDashboardLock];

/// `op_log_ui_action`: records one of [`UI_ACTIONS`] and refuses any other name. `detail: "auto"`
/// marks a lock the app did by itself (the window ran out, or the dashboard was left), written as
/// actor `system`.
#[tauri::command]
pub fn op_log_ui_action(
    state: State<AppState>,
    action: String,
    target: Option<i32>,
    detail: Option<String>,
) -> Result<(), String> {
    record_ui_action(&state, &action, target, detail.as_deref())
}

/// [`op_log_ui_action`]'s body.
fn record_ui_action(
    state: &AppState,
    action: &str,
    device_id: Option<i32>,
    detail: Option<&str>,
) -> Result<(), String> {
    let action = UI_ACTIONS
        .into_iter()
        .find(|allowed| allowed.as_str() == action)
        .ok_or("unknown UI action")?;
    let actor = match (action, detail) {
        (_, None) => OpActor::Desktop,
        (OpAction::UiDashboardLock, Some("auto")) => OpActor::System,
        _ => return Err("unknown UI action detail".to_owned()),
    };
    let devices = targets(device_id.as_slice());
    track_sync(state, actor, || (), |()| OpEntry::bare(action, &devices));
    Ok(())
}

// ── the viewer's command ─────────────────────────────────────────────────

/// `op_log_recent`: the newest history entries that match, newest first, at most 500 (`limit` is
/// clamped by the log). `actor` is `desktop`, `lan_web`, `server_sse`, `scheduler` or `system`.
/// Read-only; reads the file off the async workers' way with `run_blocking`.
#[tauri::command]
pub async fn op_log_recent(
    state: State<'_, AppState>,
    limit: Option<u32>,
    actor: Option<String>,
    device: Option<i32>,
    errors_only: Option<bool>,
) -> Result<Vec<serde_json::Value>, String> {
    Ok(acc_xbee::blocking::run_blocking(|| {
        recent_entries(&state, limit, actor, device, errors_only)
    }))
}

/// [`op_log_recent`]'s body.
fn recent_entries(
    state: &AppState,
    limit: Option<u32>,
    actor: Option<String>,
    device: Option<i32>,
    errors_only: Option<bool>,
) -> Vec<serde_json::Value> {
    let device = match device {
        None => None,
        Some(id) => match u8::try_from(id) {
            Ok(id) => Some(id),
            // No entry can name a device outside a byte.
            Err(_) => return Vec::new(),
        },
    };
    let filter = OpFilter {
        actor_kind: actor.filter(|kind| !kind.trim().is_empty()),
        device,
        errors_only: errors_only.unwrap_or(false),
    };
    let limit = limit.map_or(acc_core::oplog::RECENT_LIMIT, |limit| limit as usize);
    state.op_log.recent(limit, &filter)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use std::sync::{Arc, Mutex};

    use tracing::instrument::WithSubscriber;
    use tracing_subscriber::fmt::MakeWriter;

    #[derive(Clone, Default)]
    struct Capture(Arc<Mutex<Vec<u8>>>);

    impl Write for Capture {
        fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
            self.0.lock().unwrap().extend_from_slice(bytes);
            Ok(bytes.len())
        }
        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }

    impl<'a> MakeWriter<'a> for Capture {
        type Writer = Capture;
        fn make_writer(&'a self) -> Capture {
            self.clone()
        }
    }

    impl Capture {
        fn text(&self) -> String {
            String::from_utf8(self.0.lock().unwrap().clone()).unwrap()
        }
    }

    fn dispatch(capture: &Capture) -> tracing::Dispatch {
        // Callsites cache whether any subscriber wants them. With none installed in the process, a
        // test that ran first (the `acc-core` summary line is one) can leave "never" behind for the
        // tests that capture; a process-wide subscriber that writes nowhere keeps them "sometimes".
        static GLOBAL: std::sync::Once = std::sync::Once::new();
        GLOBAL.call_once(|| {
            let _ = tracing::subscriber::set_global_default(
                tracing_subscriber::fmt()
                    .with_writer(std::io::sink)
                    .finish(),
            );
        });
        tracing::Dispatch::new(
            tracing_subscriber::fmt()
                .with_writer(capture.clone())
                .with_ansi(false)
                .finish(),
        )
    }

    fn history(state: &AppState) -> Vec<serde_json::Value> {
        state.op_log.recent(500, &OpFilter::default())
    }

    #[tokio::test]
    async fn a_tracked_operation_is_recorded_with_its_actor_outcome_and_time() {
        let dir = tempfile::tempdir().unwrap();
        let state = AppState::new(dir.path().into());

        let ok: Result<(), String> = track(&state, OpActor::Desktop, async { Ok(()) }, |r| {
            OpEntry::power(12, true).outcome(plain(r))
        })
        .await;
        let refused: Result<(), String> = track(
            &state,
            OpActor::Desktop,
            async { Err("[serial.safeMode] Safe mode does not open serial ports.".to_owned()) },
            |r| OpEntry::power(12, false).outcome(plain(r)),
        )
        .await;
        assert!(ok.is_ok() && refused.is_err(), "the result passes through");

        let entries = history(&state);
        assert_eq!(entries.len(), 2);
        let (newest, oldest) = (&entries[0], &entries[1]);
        assert_eq!(oldest["action"], "power.on");
        assert_eq!(oldest["outcome"], "ok");
        assert_eq!(oldest["actor"]["kind"], "desktop");
        assert!(oldest["ms"].is_u64());
        assert!(!oldest["op_id"].as_str().unwrap().is_empty());
        assert_eq!(newest["action"], "power.off");
        assert_eq!(newest["outcome"], "error");
        assert_eq!(newest["error_code"], "serial.safeMode");
        assert_ne!(newest["op_id"], oldest["op_id"]);
    }

    #[test]
    fn a_synchronous_command_is_tracked_the_same_way() {
        let dir = tempfile::tempdir().unwrap();
        let state = AppState::new(dir.path().into());
        let answer = track_sync(&state, OpActor::System, || 7, |_| OpEntry::startup(true));
        assert_eq!(answer, 7);
        assert_eq!(history(&state)[0]["actor"]["kind"], "system");
    }

    #[tokio::test]
    async fn nothing_is_recorded_for_none_and_a_broken_entry_never_fails_the_operation() {
        let dir = tempfile::tempdir().unwrap();
        let state = AppState::new(dir.path().into());

        let none = track(&state, OpActor::Desktop, async { 1 }, |_| None::<OpEntry>).await;
        let broken: i32 = track(&state, OpActor::Desktop, async { 2 }, |_| -> OpEntry {
            panic!("a bug in the entry closure")
        })
        .await;
        assert_eq!((none, broken), (1, 2));
        assert!(history(&state).is_empty());
    }

    #[tokio::test]
    async fn an_unwritable_history_does_not_fail_the_operation() {
        let dir = tempfile::tempdir().unwrap();
        let mut state = AppState::new(dir.path().into());
        // The "file" is a directory, so every append fails.
        let blocked = dir.path().join("blocked");
        std::fs::create_dir(&blocked).unwrap();
        state.op_log = OpLog::new(&blocked);

        let answer = track(&state, OpActor::Desktop, async { "done" }, |_| {
            OpEntry::power(1, true)
        })
        .await;
        assert_eq!(answer, "done");
    }

    /// The op span reaches the `acc::comm` lines the work writes — also after an `.await` and across
    /// `run_blocking`, the way `SerialService` runs an exchange — and the history's own `acc::op`
    /// summary line is written under the same span.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn op_span_fields_appear_on_comm_lines_and_the_summary() {
        let dir = tempfile::tempdir().unwrap();
        let state = AppState::new(dir.path().into());
        let capture = Capture::default();

        track(
            &state,
            OpActor::Desktop,
            async {
                tokio::task::yield_now().await;
                acc_xbee::blocking::run_blocking(|| {
                    tracing::info!(target: "acc::comm", dev = 12, outcome = "ok", "POWER_CTRL");
                });
            },
            |()| OpEntry::power(12, true),
        )
        .with_subscriber(dispatch(&capture))
        .await;

        let text = capture.text();
        let id = history(&state)[0]["op_id"].as_str().unwrap().to_owned();
        let comm = text
            .lines()
            .find(|l| l.contains("acc::comm"))
            .expect("a comm line");
        assert!(
            comm.contains(&format!("op{{op_id={id} actor=desktop}}")),
            "comm line without the op span: {comm}"
        );
        let summary = text
            .lines()
            .find(|l| l.contains("acc::op"))
            .unwrap_or_else(|| panic!("a summary line in: {text}"));
        assert!(
            summary.contains(&format!("op{{op_id={id} actor=desktop}}")),
            "{summary}"
        );
        assert!(summary.contains("power.on"), "{summary}");
    }

    /// Work handed to the blocking pool loses the span unless it is carried over.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn with_current_span_carries_the_span_to_another_thread() {
        let dir = tempfile::tempdir().unwrap();
        let state = AppState::new(dir.path().into());
        let capture = Capture::default();

        track(
            &state,
            OpActor::Scheduler,
            async {
                let job = with_current_span(|| tracing::info!(target: "acc::comm", "carried"));
                let bare = || tracing::info!(target: "acc::comm", "bare");
                let dispatch = tracing::dispatcher::get_default(Clone::clone);
                std::thread::scope(|scope| {
                    scope.spawn(|| tracing::dispatcher::with_default(&dispatch, job));
                    scope.spawn(|| tracing::dispatcher::with_default(&dispatch, bare));
                });
            },
            |()| OpEntry::operating_hours(OpAction::ScheduleAutoSend, &[3]),
        )
        .with_subscriber(dispatch(&capture))
        .await;

        let text = capture.text();
        let carried = text.lines().find(|l| l.contains("carried")).unwrap();
        let bare = text.lines().find(|l| l.contains("bare")).unwrap();
        assert!(carried.contains("actor=scheduler"), "{carried}");
        assert!(!bare.contains("op{"), "{bare}");
    }

    #[test]
    fn messages_keep_their_code_and_the_connection_refusal_has_one() {
        let code = |outcome: OpOutcome| match outcome {
            OpOutcome::Error { code, .. } => code,
            other => panic!("{other:?}"),
        };
        assert_eq!(
            code(error_from_message(
                "[savedDevices.corrupt] The file is not a list."
            )),
            "savedDevices.corrupt"
        );
        assert_eq!(
            code(error_from_message(crate::commands::device::NOT_CONNECTED)),
            "not_connected"
        );
        assert_eq!(code(error_from_message("port busy")), "failed");
        assert_eq!(code(error_from_message("[not a code] text")), "failed");
        assert_eq!(code(lan_error(&CommandError::NotFound)), "not_found");
    }

    #[test]
    fn a_secret_commands_error_loses_its_text() {
        let failed: Result<(), String> = Err("could not store key AKIA-SECRET".to_owned());
        match code_only(&failed) {
            OpOutcome::Error { message, .. } => assert!(!message.contains("SECRET")),
            other => panic!("{other:?}"),
        }
        assert_eq!(code_only(&Ok::<(), String>(())), OpOutcome::Ok);
    }

    #[test]
    fn targets_are_only_real_unicast_ids() {
        assert_eq!(target(12), [12]);
        assert!(
            target(0).is_empty()
                && target(255).is_empty()
                && target(-3).is_empty()
                && target(300).is_empty()
        );
        assert_eq!(targets(&[1, 0, 254, 255]), [1, 254]);
        assert_eq!(byte(-5), 0);
        assert_eq!(byte(999), 255);
        assert_eq!(known("KO", &["ko", "en"]), Some("ko"));
        assert_eq!(known("x", &["ko", "en"]), None);
    }

    #[test]
    fn motion_names_map_to_the_history_actions() {
        for (name, action) in [
            ("Play", "motion.play"),
            ("Pause", "motion.pause"),
            ("Stop", "motion.stop"),
            ("RepeatPlay", "motion.repeat"),
            ("Seek", "motion.seek"),
        ] {
            let entry = motion_entry(name, &[2]).unwrap();
            assert!(entry.summary().starts_with(action));
        }
        assert!(motion_entry("Rewind", &[2]).is_none());
    }

    #[test]
    fn a_phone_is_written_with_role_label_session_and_address() {
        let phone = Actor::Web {
            role: Role::Staff,
            label: "phone ···17".into(),
            session_id: "s_1".into(),
        };
        match lan_actor(&phone, Some("192.168.0.17".into())) {
            OpActor::LanWeb(client) => {
                assert_eq!(client.role, OpRole::Staff);
                assert_eq!(client.label, "phone ···17");
                assert_eq!(client.session, "s_1");
                assert_eq!(client.ip, "192.168.0.17");
            }
            other => panic!("{other:?}"),
        }
        assert_eq!(lan_actor(&Actor::Pc, None), OpActor::Desktop);
        match lan_actor(&phone, None) {
            OpActor::LanWeb(client) => assert_eq!(client.ip, "unknown"),
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn a_front_end_click_is_recorded_only_when_allowlisted() {
        let dir = tempfile::tempdir().unwrap();
        let state = AppState::new(dir.path().into());

        record_ui_action(&state, "ui.dashboard.unlock", None, None).unwrap();
        record_ui_action(&state, "ui.dashboard.lock", None, None).unwrap();
        record_ui_action(&state, "ui.dashboard.lock", None, Some("auto")).unwrap();
        for (action, detail) in [
            ("power.on", None),
            ("saved_devices.undo", None),
            ("ui.language", None),
            ("", None),
            ("ui.dashboard.unlock", Some("auto")),
            ("ui.dashboard.lock", Some("anything")),
        ] {
            assert!(
                record_ui_action(&state, action, None, detail).is_err(),
                "{action} {detail:?}"
            );
        }

        let recorded: Vec<(String, String)> = history(&state)
            .iter()
            .rev()
            .map(|entry| {
                (
                    entry["action"].as_str().unwrap().to_owned(),
                    entry["actor"]["kind"].as_str().unwrap().to_owned(),
                )
            })
            .collect();
        let expected = [
            ("ui.dashboard.unlock", "desktop"),
            ("ui.dashboard.lock", "desktop"),
            ("ui.dashboard.lock", "system"),
        ]
        .map(|(action, actor)| (action.to_owned(), actor.to_owned()));
        assert_eq!(recorded, expected);
    }

    #[test]
    fn recent_entries_filters_and_returns_newest_first() {
        let dir = tempfile::tempdir().unwrap();
        let state = AppState::new(dir.path().into());
        state.op_log.record(OpEntry::power(1, true));
        state
            .op_log
            .record(OpEntry::power(2, false).outcome(OpOutcome::error("failed", "x")));
        state
            .op_log
            .record(OpEntry::power(2, true).actor(OpActor::Scheduler));

        let all = recent_entries(&state, None, None, None, None);
        assert_eq!(all.len(), 3);
        assert_eq!(all[0]["actor"]["kind"], "scheduler");
        assert_eq!(recent_entries(&state, Some(1), None, None, None).len(), 1);
        assert_eq!(
            recent_entries(&state, Some(10), None, None, Some(true)).len(),
            1
        );
        assert_eq!(
            recent_entries(&state, None, Some("desktop".into()), Some(2), None).len(),
            1
        );
        assert!(recent_entries(&state, None, None, Some(999), None).is_empty());
    }
}
