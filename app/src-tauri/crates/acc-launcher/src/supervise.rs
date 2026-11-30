//! Slice 4b: count failed launches in `launch-state.json`, start the app in safe mode after a crash
//! loop, and restart it a bounded number of times. Slice 4c: install a staged update
//! (`install::install_pending`) before the first start and on exit code 75, then start the app
//! again, all while holding the supervisor lock (`lock`). Slice 4d: when safe mode failed too, or
//! the app will not start at all, repair the install (`recovery::recover`) and start it again.
//!
//! The record and its rules are `acc_update::launch_state` and the app writes the same file, so
//! the launcher only fills the gaps the app cannot fill itself and never counts a failure twice:
//!
//! * The app's panic hook already recorded the failure (`failed`): count nothing.
//! * The app recorded its start but died without reporting (`started`): record the failure. The
//!   app's next `record_start` would have counted that launch anyway; once it says `failed` it
//!   does not, so the total is the same either way.
//! * The app never got as far as recording its start (died before `setup`, no WebView2): record a
//!   start of [`APP_VERSION`](crate::paths::APP_VERSION) and a failure, exactly what the app would
//!   have written.
//!
//! "The app recorded this run" means `last_start` changed while it ran. The launcher writes only
//! after the child has exited, so the two never write at the same time.

use std::ffi::OsString;
use std::path::Path;
use std::time::{Duration, SystemTime};

use acc_update::launch_state::{LaunchResult, LaunchState, HEARTBEAT_FILE, LAUNCH_STATE_FILE};
use acc_update::safe_mode::{self, SafeModeReason, SAFE_MODE_FLAG};
use acc_update::signature::TrustedKeys;
use acc_update::EXIT_INSTALL_UPDATE;

use crate::cache::{self, Trigger};
use crate::install::{install_pending, Handoff, InstallContext, Installer};
use crate::outcome::{ChildOutcome, Exit};
use crate::paths::PRODUCT_NAME;
use crate::recovery::{self, needs_recovery, Fetchers, Recovered, Recovery};
use crate::watchdog::{Clock, HeartbeatWatch};
use crate::{launch, LaunchError};
use crate::{lock, log as launcher_log};

/// A non-zero exit sooner than this after the start counts as a failed launch even when the app
/// left no record of the run (an app that dies before `setup`, or a version that does not write
/// `launch-state.json`). With a record, the record decides.
pub const FAST_FAILURE: Duration = Duration::from_secs(30);

/// Automatic restarts after counted failures, per launcher invocation.
pub const MAX_AUTO_RESTARTS: u32 = 3;

/// Wait before the first automatic restart; doubled for each further one (2 s, 4 s, 8 s).
pub const RESTART_BACKOFF: Duration = Duration::from_secs(2);

/// Exit-75 handoffs per launcher invocation, so an app that keeps asking (a staged update that is
/// refused every time) does not loop forever.
pub const MAX_INSTALL_HANDOFFS: u32 = 3;

/// How a run ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RunEnd {
    pub outcome: ChildOutcome,
    /// Set when the watchdog killed the app: heartbeat silence at that moment.
    pub stalled_for: Option<Duration>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Verdict {
    /// Exit code 0: closed by the operator or quit on purpose. The launcher exits too.
    Normal,
    /// [`EXIT_INSTALL_UPDATE`]: install what the app staged, then start it again.
    InstallHandoff,
    /// Non-zero, but not a failed launch: the app had already been declared healthy (or said it
    /// exited on purpose), or it ran past [`FAST_FAILURE`] without leaving a record.
    Uncounted,
    /// A failed launch. `recorded_by_app`: the app's panic hook has already counted it.
    Crash { recorded_by_app: bool },
}

/// Whether the app wrote its own start record during the run (`before` read just before spawn,
/// `after` just after exit).
fn app_recorded(before: &LaunchState, after: &LaunchState) -> bool {
    after.last_start.is_some() && after.last_start != before.last_start
}

pub fn classify(end: &RunEnd, before: &LaunchState, after: &LaunchState) -> Verdict {
    let recorded = app_recorded(before, after);
    let recorded_failure = recorded && after.last_result == LaunchResult::Failed;
    if end.stalled_for.is_some() {
        // A hang counts even after the launch was declared healthy.
        return Verdict::Crash {
            recorded_by_app: recorded_failure,
        };
    }
    match end.outcome.exit {
        Exit::Code(0) => return Verdict::Normal,
        Exit::Code(EXIT_INSTALL_UPDATE) => return Verdict::InstallHandoff,
        _ => {}
    }
    if !recorded {
        return if end.outcome.lifetime < FAST_FAILURE {
            Verdict::Crash {
                recorded_by_app: false,
            }
        } else {
            Verdict::Uncounted
        };
    }
    match after.last_result {
        LaunchResult::Failed => Verdict::Crash {
            recorded_by_app: true,
        },
        LaunchResult::Started | LaunchResult::Unknown => Verdict::Crash {
            recorded_by_app: false,
        },
        LaunchResult::Healthy | LaunchResult::CleanExit => Verdict::Uncounted,
    }
}

/// The `last_failure` text the launcher records.
pub fn failure_detail(end: &RunEnd) -> String {
    let lifetime = end.outcome.lifetime.as_secs_f64();
    match (end.stalled_for, end.outcome.exit) {
        (Some(silence), _) => format!(
            "launcher: no heartbeat for {}s, killed after {lifetime:.1}s",
            silence.as_secs()
        ),
        (None, Exit::Code(code)) => format!("launcher: exit code {code} after {lifetime:.1}s"),
        (None, Exit::Signal(signal)) => {
            format!("launcher: killed by signal {signal} after {lifetime:.1}s")
        }
    }
}

/// What to run and where its state lives.
pub struct Target<'a> {
    pub exe: &'a Path,
    pub args: &'a [OsString],
    pub data_dir: &'a Path,
    /// The installed app's version ([`APP_VERSION`](crate::paths::APP_VERSION) in the launcher).
    pub version: &'a str,
    /// `ACC_SAFE_MODE` as the app will see it (the child inherits the environment).
    pub safe_mode_env: Option<&'a str>,
    /// Trusted for staged installers (`COMPILED_PUBKEYS` in the launcher); `None`: never install.
    pub keys: Option<&'a TrustedKeys>,
    pub installer: &'a dyn Installer,
    /// For recovery's update check; `None`: recover from the installer cache only.
    pub fetchers: Option<Fetchers<'a>>,
    /// Shows the operator why the launcher gave up (a message box on Windows).
    pub alert: &'a dyn Fn(&str),
}

/// Runs the app until it ends without a counted failure or an install handoff, crashes in safe
/// mode and cannot be recovered, or has been restarted [`MAX_AUTO_RESTARTS`] times. Returns the
/// last run's exit code.
///
/// Installs and recovers only while it holds the supervisor lock: a second launcher (the operator
/// started it twice) supervises its app as before but leaves `updates/` to the first.
pub fn supervise(
    target: &Target,
    clock: &dyn Clock,
    log: &mut dyn FnMut(&str),
) -> Result<i32, LaunchError> {
    let state_path = target.data_dir.join(LAUNCH_STATE_FILE);
    let heartbeat_path = target.data_dir.join(HEARTBEAT_FILE);
    let mut version = target.version.to_owned();
    let mut restarts = 0;
    let mut handoffs = 0;

    let lock = match lock::try_acquire(target.data_dir) {
        Ok(lock) => lock,
        Err(e) => {
            log(&format!("warning: cannot take the supervisor lock: {e}"));
            None
        }
    };
    if lock.is_none() {
        log("another launcher holds the supervisor lock; not installing updates");
    } else {
        cache::sweep_exec_copies(target.data_dir, log);
    }
    // Returns whether an install was attempted, after which the app is (re)started.
    let install = |version: &mut String, log: &mut dyn FnMut(&str)| {
        if lock.is_none() {
            return false;
        }
        let ctx = InstallContext {
            data_dir: target.data_dir,
            installed: version.as_str(),
            keys: target.keys,
            installer: target.installer,
        };
        match install_pending(&ctx, SystemTime::now().into(), log) {
            Handoff::Nothing => false,
            Handoff::Installed { version: new } => {
                *version = new.to_string();
                true
            }
            Handoff::Refused(_) | Handoff::Failed(_) => true,
        }
    };
    // Returns why not when nothing was installed.
    let recover = |trigger, version: &mut String, log: &mut dyn FnMut(&str)| {
        if lock.is_none() {
            return Err("another launcher holds the supervisor lock".to_owned());
        }
        let r = Recovery {
            data_dir: target.data_dir,
            installed: version.as_str(),
            keys: target.keys,
            installer: target.installer,
            fetchers: target.fetchers,
        };
        match recovery::recover(&r, trigger, SystemTime::now().into(), log) {
            Recovered::Installed(new) => {
                *version = new.to_string();
                Ok(())
            }
            Recovered::Not(why) => Err(why),
        }
    };
    let give_up = |problem: &str, why: &str, log: &mut dyn FnMut(&str)| {
        let text = format!(
            "{PRODUCT_NAME}: {problem}, and the launcher could not repair it ({why}). Log: {}",
            launcher_log::log_path(target.data_dir).display()
        );
        log(&format!("error: {text}"));
        (target.alert)(&text);
    };

    // Staged by `--check-only` while the app was running.
    install(&mut version, log);
    // The last launcher gave up after safe mode failed: repair first. If that is not possible the
    // app still gets its safe-mode start, and its failure ends in the error below.
    if needs_recovery(&LaunchState::load(&state_path), &version) {
        if let Err(why) = recover(Trigger::CrashLoop, &mut version, log) {
            log(&format!("not recovered ({why}); starting the app anyway"));
        }
    }

    loop {
        let before = LaunchState::load(&state_path);
        // The app decides safe mode itself after its `record_start`; predict the same call on a
        // copy. Passing the flag also covers an app that dies before it gets to decide.
        let mut predicted = before.clone();
        predicted.record_start(&version, SystemTime::now().into());
        let safe_mode = safe_mode::decide(
            target.args.iter().map(|a| a.to_string_lossy()),
            target.safe_mode_env,
            &predicted,
            &version,
        );
        let mut args = target.args.to_vec();
        if safe_mode == Some(SafeModeReason::CrashLoop) {
            log(&format!(
                "crash loop: {} failed launches of {version} in a row, starting with {SAFE_MODE_FLAG}",
                predicted.consecutive_failures
            ));
            args.push(SAFE_MODE_FLAG.into());
        }

        let spawned_at = SystemTime::now().into();
        let mut heartbeat = HeartbeatWatch::new(heartbeat_path.clone());
        // Only while an exit 75 would be installed (below); otherwise the app installs by itself.
        let installs_on_handoff = lock.is_some() && handoffs < MAX_INSTALL_HANDOFFS;
        let end = match launch(
            target.exe,
            &args,
            installs_on_handoff,
            &mut heartbeat,
            clock,
            log,
        ) {
            Ok(end) => end,
            Err(e @ (LaunchError::AppMissing(_) | LaunchError::Spawn { .. })) => {
                match recover(Trigger::AppWontStart, &mut version, log) {
                    Ok(()) => {
                        log("starting the app again after the repair");
                        continue;
                    }
                    Err(why) => {
                        give_up(&e.to_string(), &why, log);
                        return Err(e);
                    }
                }
            }
            Err(e) => return Err(e),
        };
        let code = end.outcome.exit_code();
        let after = LaunchState::load(&state_path);
        if app_recorded(&before, &after)
            && matches!(
                after.last_result,
                LaunchResult::Healthy | LaunchResult::CleanExit
            )
        {
            recovery::reset_attempts(target.data_dir, log);
        }

        match classify(&end, &before, &after) {
            Verdict::Normal => return Ok(code),
            Verdict::InstallHandoff => {
                // Exit 75 is on purpose, but an app leaving through `process::exit` never records
                // that, and its next start would count this launch as failed.
                if app_recorded(&before, &after) && after.last_result == LaunchResult::Started {
                    let mut state = after.clone();
                    state.record_clean_exit();
                    if let Err(e) = state.save(&state_path) {
                        log(&format!("warning: cannot save {state_path:?}: {e}"));
                    }
                }
                if lock.is_none() || handoffs == MAX_INSTALL_HANDOFFS {
                    log("exit 75: not installing (no supervisor lock, or handoffs used up)");
                    return Ok(code);
                }
                handoffs += 1;
                if !install(&mut version, log) {
                    log("exit 75 but nothing is staged");
                }
                log("starting the app again after the install handoff");
                continue;
            }
            Verdict::Uncounted => {
                log("not counted as a failed launch (healthy, deliberate, or slow without a record)");
                return Ok(code);
            }
            Verdict::Crash {
                recorded_by_app: true,
            } => log(&format!(
                "failed launch already recorded by the app ({} in a row)",
                after.consecutive_failures
            )),
            Verdict::Crash {
                recorded_by_app: false,
            } => {
                let detail = failure_detail(&end);
                let mut state = after.clone();
                if !app_recorded(&before, &state) {
                    state.record_start(&version, spawned_at);
                }
                state.record_failure_with(&detail);
                if let Err(e) = state.save(&state_path) {
                    log(&format!("warning: cannot save {state_path:?}: {e}"));
                }
                log(&format!(
                    "failed launch counted ({} in a row): {detail}",
                    state.consecutive_failures
                ));
            }
        }

        if safe_mode.is_some() {
            if !needs_recovery(&LaunchState::load(&state_path), &version) {
                log("failed in safe mode; not restarting");
                return Ok(code);
            }
            match recover(Trigger::CrashLoop, &mut version, log) {
                Ok(()) => {
                    log("starting the app again after the repair");
                    restarts = 0;
                    continue;
                }
                Err(why) => {
                    give_up(&format!("{version} failed in safe mode"), &why, log);
                    return Ok(code);
                }
            }
        }
        if restarts == MAX_AUTO_RESTARTS {
            log(&format!(
                "{MAX_AUTO_RESTARTS} automatic restarts used; not restarting"
            ));
            return Ok(code);
        }
        restarts += 1;
        let delay = RESTART_BACKOFF * 2u32.pow(restarts - 1);
        log(&format!(
            "restart {restarts}/{MAX_AUTO_RESTARTS} in {}s",
            delay.as_secs()
        ));
        clock.sleep(delay);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::{DateTime, Utc};

    fn t(secs: i64) -> DateTime<Utc> {
        DateTime::from_timestamp(1_700_000_000 + secs, 0).unwrap()
    }

    fn end(exit: Exit, lifetime_secs: u64) -> RunEnd {
        RunEnd {
            outcome: ChildOutcome {
                pid: 7,
                exit,
                lifetime: Duration::from_secs(lifetime_secs),
            },
            stalled_for: None,
        }
    }

    /// A record from an earlier run, and the same record after this run's app wrote `result`.
    fn records(result: LaunchResult) -> (LaunchState, LaunchState) {
        let mut before = LaunchState::default();
        before.record_start("1.1.20", t(0));
        before.record_healthy();
        let mut after = before.clone();
        after.record_start("1.1.20", t(100));
        after.last_result = result;
        (before, after)
    }

    const CRASH: Verdict = Verdict::Crash {
        recorded_by_app: false,
    };
    const RECORDED: Verdict = Verdict::Crash {
        recorded_by_app: true,
    };

    #[test]
    fn exit_zero_and_install_handoff_are_never_failures() {
        let (before, after) = records(LaunchResult::Started);
        for lifetime in [0, 1_000] {
            assert_eq!(
                classify(&end(Exit::Code(0), lifetime), &before, &after),
                Verdict::Normal
            );
            assert_eq!(
                classify(
                    &end(Exit::Code(EXIT_INSTALL_UPDATE), lifetime),
                    &before,
                    &after
                ),
                Verdict::InstallHandoff
            );
        }
    }

    #[test]
    fn without_a_record_of_the_run_the_lifetime_decides() {
        let (before, _) = records(LaunchResult::Started);
        for exit in [Exit::Code(1), Exit::Code(-1073741819), Exit::Signal(9)] {
            assert_eq!(classify(&end(exit, 0), &before, &before), CRASH);
            assert_eq!(classify(&end(exit, 29), &before, &before), CRASH);
            assert_eq!(
                classify(&end(exit, 30), &before, &before),
                Verdict::Uncounted
            );
        }
        let empty = LaunchState::default();
        assert_eq!(classify(&end(Exit::Code(1), 1), &empty, &empty), CRASH);
    }

    #[test]
    fn with_a_record_of_the_run_the_record_decides() {
        for (result, verdict) in [
            (LaunchResult::Failed, RECORDED),
            (LaunchResult::Started, CRASH),
            (LaunchResult::Unknown, CRASH),
            (LaunchResult::Healthy, Verdict::Uncounted),
            (LaunchResult::CleanExit, Verdict::Uncounted),
        ] {
            let (before, after) = records(result);
            // Lifetime does not matter: a long white screen is still a failed launch.
            for lifetime in [1, 3_600] {
                assert_eq!(
                    classify(&end(Exit::Code(3), lifetime), &before, &after),
                    verdict,
                    "{result:?} {lifetime}s"
                );
            }
        }
    }

    #[test]
    fn a_stall_is_a_failure_even_after_healthy_but_not_counted_twice() {
        let stalled = |exit| RunEnd {
            stalled_for: Some(Duration::from_secs(301)),
            ..end(exit, 4_000)
        };
        let (before, healthy) = records(LaunchResult::Healthy);
        assert_eq!(classify(&stalled(Exit::Code(1)), &before, &healthy), CRASH);
        assert_eq!(classify(&stalled(Exit::Code(0)), &before, &before), CRASH);
        let (before, failed) = records(LaunchResult::Failed);
        assert_eq!(
            classify(&stalled(Exit::Signal(9)), &before, &failed),
            RECORDED
        );
    }

    #[test]
    fn failure_detail_names_the_cause_and_lifetime() {
        assert_eq!(
            failure_detail(&end(Exit::Code(3), 2)),
            "launcher: exit code 3 after 2.0s"
        );
        assert_eq!(
            failure_detail(&end(Exit::Signal(6), 0)),
            "launcher: killed by signal 6 after 0.0s"
        );
        let stalled = RunEnd {
            stalled_for: Some(Duration::from_secs(301)),
            ..end(Exit::Code(1), 700)
        };
        assert_eq!(
            failure_detail(&stalled),
            "launcher: no heartbeat for 301s, killed after 700.0s"
        );
    }
}
