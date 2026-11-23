//! What the app tells its UI about updating: [`UpdaterStatus`] and the types inside it.
//!
//! This is the one contract between the Rust updater and the frontend (`updater://status` events,
//! the `updater_*` commands, `recovery.html`). Everything serializes as camelCase JSON; the
//! TypeScript mirror lives in `app/src/ipc/updater.ts` and `tests/status_contract.rs` pins the
//! exact shape both sides read.
//!
//! [`interpret`] is the pure step between the policy's [`Decision`] and the status: what to show,
//! and whether (and how automatically) to install.

use std::time::Duration;

use chrono::{DateTime, Utc};
use semver::Version;
use serde::{Deserialize, Serialize};
use url::Url;

use crate::config::NotConfiguredReason;
use crate::endpoints::{Attempt, FetchFailure, FetchStep, Stage};
use crate::manifest::Manifest;
use crate::policy::{Decision, UpdateReason, UpdateTarget};
use crate::safe_mode::SafeModeReason;
use crate::scheduler::BusyReason;

/// The channel this build follows until a setting says otherwise.
pub const DEFAULT_CHANNEL: &str = "stable";

/// Where an update attempt failed: the fetch stages of [`Stage`], plus what happens after them.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ErrorStage {
    Dns,
    Tcp,
    Tls,
    Http,
    Manifest,
    Signature,
    Download,
    Install,
    /// The updater cannot run at all (bad key, no endpoint, the plugin refused to build).
    Config,
}

impl From<Stage> for ErrorStage {
    fn from(stage: Stage) -> Self {
        match stage {
            Stage::Dns => ErrorStage::Dns,
            Stage::Tcp => ErrorStage::Tcp,
            Stage::Tls => ErrorStage::Tls,
            Stage::Http => ErrorStage::Http,
            Stage::Manifest => ErrorStage::Manifest,
            Stage::Signature => ErrorStage::Signature,
        }
    }
}

/// A failed update step, with enough context to act on without reading a log.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateError {
    /// The endpoint (or download URL) involved, when there was one. Never carries credentials:
    /// [`crate::endpoints::check_url`] refuses URLs that do.
    pub endpoint: Option<String>,
    pub stage: ErrorStage,
    pub detail: String,
    pub elapsed_ms: u64,
}

impl UpdateError {
    pub fn new(stage: ErrorStage, detail: impl Into<String>) -> Self {
        Self {
            endpoint: None,
            stage,
            detail: detail.into(),
            elapsed_ms: 0,
        }
    }

    pub fn with_endpoint(mut self, endpoint: impl Into<String>) -> Self {
        self.endpoint = Some(endpoint.into());
        self
    }

    pub fn with_elapsed_ms(mut self, elapsed_ms: u64) -> Self {
        self.elapsed_ms = elapsed_ms;
        self
    }

    pub fn from_attempt(attempt: &Attempt) -> Self {
        Self {
            endpoint: Some(attempt.endpoint.clone()),
            stage: attempt.stage.into(),
            detail: attempt.detail.clone(),
            elapsed_ms: attempt.elapsed_ms,
        }
    }

    /// The error shown when every endpoint failed. It is the **first** endpoint's failure: that is
    /// the preferred one, the one an operator can fix; the rest are counted in `detail`.
    pub fn from_failure(failure: &FetchFailure) -> Self {
        let Some(first) = failure.attempts.first() else {
            return Self::new(ErrorStage::Config, "no update endpoint to ask");
        };
        let mut error = Self::from_attempt(first);
        let others = failure.attempts.len() - 1;
        if others > 0 {
            error.detail = format!("{}; {others} other endpoint(s) also failed", error.detail);
        }
        error
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum UpdateState {
    /// No usable public key or endpoint: the updater is off, and says why.
    NotConfigured,
    Idle,
    Checking,
    UpToDate,
    Available,
    Downloading,
    Installing,
    Error,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum AvailableKind {
    Update,
    /// A step back to the previous release (crash loop). Always automatic.
    Rollback,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AvailableUpdate {
    pub version: String,
    pub notes: Option<String>,
    /// Installs without asking: below `min_version`, `force`, a kill switch, a crash-loop fix.
    pub force: bool,
    pub kind: AvailableKind,
    pub pub_date: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadProgress {
    pub downloaded: u64,
    /// `None` when the server did not announce a length.
    pub total: Option<u64>,
}

impl DownloadProgress {
    /// 0.0..=1.0, or `None` without a (non-zero) total.
    pub fn fraction(&self) -> Option<f64> {
        self.total
            .filter(|t| *t > 0)
            .map(|t| (self.downloaded as f64 / t as f64).clamp(0.0, 1.0))
    }
}

/// The whole picture, sent on every change.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdaterStatus {
    pub state: UpdateState,
    pub current_version: String,
    pub channel: String,
    pub last_check_at: Option<DateTime<Utc>>,
    /// Present while an update is on offer, downloading or installing, and kept through an `Error`
    /// that happened after it was found, so the UI can offer a retry.
    pub available: Option<AvailableUpdate>,
    /// Present while `Downloading`.
    pub progress: Option<DownloadProgress>,
    /// Present in the `Error` state.
    pub error: Option<UpdateError>,
    /// The operator's kill switch is set for a release newer than this one: update required.
    pub required: bool,
    /// Present in the `NotConfigured` state.
    pub not_configured_reason: Option<NotConfiguredReason>,
    /// Why this launch is in safe mode, if it is.
    pub safe_mode: Option<SafeModeReason>,
    /// What an install that is ready is waiting out (a restart would interrupt it).
    pub waiting_for: Vec<BusyReason>,
    /// What the last failed launch said (a panic message), for the recovery page.
    pub launch_failure: Option<String>,
}

impl UpdaterStatus {
    pub fn new(current_version: impl Into<String>, channel: impl Into<String>) -> Self {
        Self {
            state: UpdateState::Idle,
            current_version: current_version.into(),
            channel: channel.into(),
            last_check_at: None,
            available: None,
            progress: None,
            error: None,
            required: false,
            not_configured_reason: None,
            safe_mode: None,
            waiting_for: Vec::new(),
            launch_failure: None,
        }
    }

    pub fn set_not_configured(&mut self, reason: NotConfiguredReason) {
        self.state = UpdateState::NotConfigured;
        self.not_configured_reason = Some(reason);
        self.available = None;
        self.progress = None;
        self.error = None;
        self.waiting_for.clear();
    }

    pub fn set_checking(&mut self) {
        self.state = UpdateState::Checking;
        self.not_configured_reason = None;
        self.error = None;
        self.progress = None;
        self.waiting_for.clear();
    }

    /// The user cancelled a check: nothing failed, so no error. Back to `Available` when an offer
    /// from an earlier check still stands (`available` is kept through a check), else `Idle`.
    pub fn set_check_cancelled(&mut self) {
        self.state = if self.available.is_some() {
            UpdateState::Available
        } else {
            UpdateState::Idle
        };
        self.error = None;
        self.progress = None;
        self.waiting_for.clear();
    }

    /// A failed step. `available` is kept: a download or install that failed leaves the offer standing.
    pub fn set_error(&mut self, error: UpdateError) {
        self.state = UpdateState::Error;
        self.error = Some(error);
        self.progress = None;
        self.waiting_for.clear();
    }

    pub fn set_downloading(&mut self, progress: DownloadProgress) {
        self.state = UpdateState::Downloading;
        self.error = None;
        self.progress = Some(progress);
        self.waiting_for.clear();
    }

    /// Downloaded and verified; `waiting_for` lists what is holding the restart back, if anything.
    pub fn set_installing(&mut self, waiting_for: Vec<BusyReason>) {
        self.state = UpdateState::Installing;
        self.error = None;
        self.progress = None;
        self.waiting_for = waiting_for;
    }

    /// Applies the result of a successful check. `last_check_at` is the caller's (it knows the clock).
    pub fn apply(&mut self, interpretation: &Interpretation, checked_at: DateTime<Utc>) {
        self.state = interpretation.state;
        self.last_check_at = Some(checked_at);
        self.available = interpretation.available.clone();
        self.error = interpretation.error.clone();
        if let Some(required) = interpretation.required {
            self.required = required;
        }
        self.not_configured_reason = None;
        self.progress = None;
        self.waiting_for.clear();
    }
}

/// What a running check is doing (`updater://check-progress`), from a [`FetchStep`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum CheckPhase {
    /// Asking the first endpoint.
    Contacting,
    /// Asking a later endpoint because the ones before it failed.
    Fallback,
    /// The manifest arrived; fetching and checking its signature.
    Verifying,
    /// This endpoint failed (`failed_stage` says where).
    AttemptFailed,
    /// A verified manifest is in; what remains is local.
    Done,
}

/// One `updater://check-progress` event. Only the endpoint's host is sent, never the URL (no query
/// strings in the UI). The TypeScript mirror is `UpdateCheckProgress` in `app/src/ipc/updater.ts`;
/// `tests/fixtures/updater-check-progress.golden.json` pins the shape.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CheckProgress {
    pub phase: CheckPhase,
    /// `host` or `host:port` of the endpoint; `None` if it does not parse as a URL.
    pub host: Option<String>,
    /// 1-based position of the endpoint in the list.
    pub index: usize,
    pub total: usize,
    /// Present for `AttemptFailed`.
    pub failed_stage: Option<ErrorStage>,
    /// Since the check started.
    pub elapsed_ms: u64,
    /// The limit for each request, after which it fails and the next endpoint is tried.
    pub timeout_ms: u64,
}

impl CheckProgress {
    /// `total` is the endpoint count, `timeout` the per-request limit, `elapsed` the time since
    /// the check started.
    pub fn from_step(
        step: &FetchStep<'_>,
        total: usize,
        timeout: Duration,
        elapsed: Duration,
    ) -> Self {
        let (phase, index, endpoint, failed_stage) = match *step {
            FetchStep::Contacting { index, endpoint } if index == 0 => {
                (CheckPhase::Contacting, index, endpoint, None)
            }
            FetchStep::Contacting { index, endpoint } => {
                (CheckPhase::Fallback, index, endpoint, None)
            }
            FetchStep::Verifying { index, endpoint } => {
                (CheckPhase::Verifying, index, endpoint, None)
            }
            FetchStep::Failed { index, attempt } => (
                CheckPhase::AttemptFailed,
                index,
                attempt.endpoint.as_str(),
                Some(attempt.stage.into()),
            ),
            FetchStep::Done { index, endpoint } => (CheckPhase::Done, index, endpoint, None),
        };
        Self {
            phase,
            host: endpoint_host(endpoint),
            index: index + 1,
            total,
            failed_stage,
            elapsed_ms: elapsed.as_millis() as u64,
            timeout_ms: timeout.as_millis() as u64,
        }
    }
}

/// `host` or `host:port` (non-default port only) of a URL.
pub fn endpoint_host(endpoint: &str) -> Option<String> {
    let url = Url::parse(endpoint).ok()?;
    let host = url.host_str()?;
    Some(match url.port() {
        Some(port) => format!("{host}:{port}"),
        None => host.to_owned(),
    })
}

/// An update to carry out, as decided by [`interpret`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct InstallPlan {
    pub target: UpdateTarget,
    /// Download and install without waiting for the user (the restart still waits for idle).
    pub automatic: bool,
    pub rollback: bool,
}

/// What a [`Decision`] means for the status and for the installer.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Interpretation {
    pub state: UpdateState,
    pub available: Option<AvailableUpdate>,
    pub error: Option<UpdateError>,
    /// `Some` sets the `required` flag, `None` leaves it as it was (a stale manifest says nothing).
    pub required: Option<bool>,
    pub install: Option<InstallPlan>,
}

fn manifest_error(detail: impl Into<String>) -> Interpretation {
    Interpretation {
        state: UpdateState::Error,
        available: None,
        error: Some(UpdateError::new(ErrorStage::Manifest, detail)),
        required: Some(false),
        install: None,
    }
}

fn nothing_to_do(required: Option<bool>) -> Interpretation {
    Interpretation {
        state: UpdateState::UpToDate,
        available: None,
        error: None,
        required,
        install: None,
    }
}

fn offer(
    manifest: &Manifest,
    target: &UpdateTarget,
    force: bool,
    kind: AvailableKind,
    required: bool,
) -> Interpretation {
    Interpretation {
        state: UpdateState::Available,
        available: Some(AvailableUpdate {
            version: target.version.to_string(),
            notes: match kind {
                // The notes describe the manifest's own release, not the one being gone back to.
                AvailableKind::Update => manifest.notes.clone(),
                AvailableKind::Rollback => None,
            },
            force,
            kind,
            pub_date: Some(manifest.pub_date),
        }),
        error: None,
        required: Some(required),
        install: Some(InstallPlan {
            target: target.clone(),
            automatic: force,
            rollback: kind == AvailableKind::Rollback,
        }),
    }
}

/// Turns the policy's answer into what the UI shows and what the installer does.
///
/// * a plain newer release is **offered** and waits for the user;
/// * forced updates (`min_version`, `force`, crash-loop fix), rollbacks and a kill switch with an
///   installable newer release are installed **automatically**;
/// * a kill switch sets `required` whether or not there is anything to install;
/// * "not in rollout" and "rollback unavailable" are quiet: nothing is wrong, nothing is offered.
pub fn interpret(decision: &Decision, manifest: &Manifest, current: &Version) -> Interpretation {
    match decision {
        Decision::UpToDate => nothing_to_do(Some(false)),
        Decision::NotInRollout { .. } => nothing_to_do(Some(false)),
        Decision::RollbackUnavailable => nothing_to_do(Some(false)),
        Decision::Update {
            target,
            force,
            reason,
        } => {
            // `CrashLoopFix` is forced by construction; the reason is not shown, the flag is.
            let _: &UpdateReason = reason;
            offer(manifest, target, *force, AvailableKind::Update, false)
        }
        Decision::Rollback { target } => offer(manifest, target, true, AvailableKind::Rollback, false),
        Decision::KillSwitch { target } => match target {
            Some(target) if target.version.cmp_precedence(current).is_gt() => {
                offer(manifest, target, true, AvailableKind::Update, true)
            }
            Some(_) => nothing_to_do(Some(true)),
            None => Interpretation {
                required: Some(true),
                ..manifest_error("update required, but the manifest has no installer for this platform")
            },
        },
        Decision::ChannelMismatch { manifest, client } => manifest_error(format!(
            "the update manifest is for channel `{manifest}`, this PC follows `{client}`"
        )),
        Decision::NoPlatform { tried } => manifest_error(format!(
            "the update manifest has no installer for this platform (looked for {})",
            tried.join(", ")
        )),
        Decision::Stale { pub_date, last_accepted } => Interpretation {
            required: None,
            ..manifest_error(format!(
                "the update manifest ({pub_date}) is older than one already accepted ({last_accepted})"
            ))
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::manifest::Manifest;
    use crate::policy::{decide, ClientContext, RollbackRequest};
    use crate::testkit::manifest_json;
    use serde_json::{json, Value};

    fn v(s: &str) -> Version {
        Version::parse(s).unwrap()
    }

    fn manifest(version: &str, acc: Option<Value>) -> Manifest {
        let mut value = manifest_json(version, acc);
        value["notes"] = json!("Release notes");
        Manifest::parse(value.to_string().as_bytes()).unwrap()
    }

    fn acc(extra: Value) -> Option<Value> {
        let mut base = json!({"schema": 1});
        for (k, val) in extra.as_object().unwrap() {
            base[k] = val.clone();
        }
        Some(base)
    }

    fn ctx() -> ClientContext {
        ClientContext {
            channel: "stable".into(),
            pc_id: "pc-001".into(),
            platform_key: "windows-x86_64".into(),
            installer: Some("nsis".into()),
            rollback: RollbackRequest::None,
            last_accepted_pub_date: None,
        }
    }

    fn run(current: &str, m: &Manifest, c: &ClientContext) -> Interpretation {
        interpret(&decide(&v(current), m, c), m, &v(current))
    }

    #[test]
    fn up_to_date_is_quiet_and_clears_required() {
        let i = run("1.1.20", &manifest("1.1.20", None), &ctx());
        assert_eq!(i.state, UpdateState::UpToDate);
        assert_eq!(i.required, Some(false));
        assert!(i.install.is_none() && i.available.is_none() && i.error.is_none());
    }

    #[test]
    fn a_plain_newer_release_is_offered_and_waits_for_the_user() {
        let m = manifest("1.1.21", None);
        let i = run("1.1.20", &m, &ctx());
        assert_eq!(i.state, UpdateState::Available);
        let available = i.available.unwrap();
        assert_eq!(available.version, "1.1.21");
        assert_eq!(available.notes.as_deref(), Some("Release notes"));
        assert!(!available.force);
        assert_eq!(available.kind, AvailableKind::Update);
        let plan = i.install.unwrap();
        assert!(!plan.automatic && !plan.rollback);
        assert_eq!(plan.target.version, v("1.1.21"));
    }

    #[test]
    fn min_version_and_force_install_automatically() {
        let below = run(
            "1.1.17",
            &manifest("1.1.21", acc(json!({"min_version": "1.1.18"}))),
            &ctx(),
        );
        assert!(below.install.as_ref().unwrap().automatic);
        assert!(below.available.as_ref().unwrap().force);

        let forced = run(
            "1.1.20",
            &manifest("1.1.21", acc(json!({"force": true}))),
            &ctx(),
        );
        assert!(forced.install.unwrap().automatic);
    }

    #[test]
    fn rollback_is_automatic_and_carries_no_release_notes() {
        let m = manifest(
            "1.1.21",
            acc(
                json!({"previous": {"version": "1.1.19", "url": "https://updates.example.com/p.exe", "signature": "cA=="}}),
            ),
        );
        let mut c = ctx();
        c.rollback = RollbackRequest::Explicit;
        let i = run("1.1.21", &m, &c);
        let available = i.available.unwrap();
        assert_eq!(available.kind, AvailableKind::Rollback);
        assert_eq!(available.version, "1.1.19");
        assert!(available.force && available.notes.is_none());
        let plan = i.install.unwrap();
        assert!(plan.automatic && plan.rollback);
        assert_eq!(plan.target.url, "https://updates.example.com/p.exe");
    }

    #[test]
    fn crash_loop_prefers_the_newer_fix_and_it_is_automatic() {
        let mut c = ctx();
        c.rollback = RollbackRequest::CrashLoop;
        let i = run("1.1.20", &manifest("1.1.21", None), &c);
        assert_eq!(i.available.as_ref().unwrap().kind, AvailableKind::Update);
        assert!(i.install.unwrap().automatic);
    }

    #[test]
    fn kill_switch_sets_required_and_installs_the_fix_automatically() {
        let m = manifest("1.1.21", acc(json!({"kill_switch": true})));
        let i = run("1.1.20", &m, &ctx());
        assert_eq!(i.required, Some(true));
        assert_eq!(i.state, UpdateState::Available);
        assert!(i.install.unwrap().automatic);
    }

    #[test]
    fn kill_switch_without_an_installer_is_required_and_an_error() {
        let m = manifest("1.1.21", acc(json!({"kill_switch": true})));
        let mut c = ctx();
        c.platform_key = "linux-x86_64".into();
        let i = run("1.1.20", &m, &c);
        assert_eq!(i.required, Some(true));
        assert_eq!(i.state, UpdateState::Error);
        assert_eq!(i.error.unwrap().stage, ErrorStage::Manifest);
        assert!(i.install.is_none());
    }

    #[test]
    fn a_kill_switch_with_nothing_newer_to_install_is_required_but_not_an_error() {
        use crate::policy::{decide_with_scope, KillSwitchScope};
        let m = manifest("1.1.21", acc(json!({"kill_switch": true})));
        let d = decide_with_scope(&v("1.1.21"), &m, &ctx(), KillSwitchScope::AllClients);
        let i = interpret(&d, &m, &v("1.1.21"));
        assert_eq!(i.required, Some(true));
        assert_eq!(i.state, UpdateState::UpToDate);
        assert!(i.install.is_none());
    }

    #[test]
    fn quiet_outcomes_offer_nothing() {
        let rollout = manifest("1.1.21", acc(json!({"rollout_percent": 0})));
        let i = run("1.1.20", &rollout, &ctx());
        assert_eq!(i.state, UpdateState::UpToDate);
        assert!(i.install.is_none());

        let mut c = ctx();
        c.rollback = RollbackRequest::Explicit;
        let none = run("1.1.20", &manifest("1.1.20", None), &c);
        assert_eq!(none.state, UpdateState::UpToDate, "nothing to go back to");
    }

    #[test]
    fn manifest_problems_are_errors_with_a_readable_detail() {
        let wrong_channel = run(
            "1.1.20",
            &manifest("1.1.21", acc(json!({"channel": "canary"}))),
            &ctx(),
        );
        assert_eq!(wrong_channel.state, UpdateState::Error);
        let detail = wrong_channel.error.unwrap().detail;
        assert!(
            detail.contains("canary") && detail.contains("stable"),
            "{detail}"
        );

        let mut c = ctx();
        c.platform_key = "linux-x86_64".into();
        let no_platform = run("1.1.20", &manifest("1.1.21", None), &c);
        assert_eq!(no_platform.state, UpdateState::Error);
        assert!(no_platform.error.unwrap().detail.contains("linux-x86_64"));
    }

    #[test]
    fn a_stale_manifest_is_an_error_that_leaves_required_alone() {
        let m = manifest("1.1.21", acc(json!({"kill_switch": true})));
        let mut c = ctx();
        c.last_accepted_pub_date = Some(m.pub_date + chrono::Duration::days(1));
        let i = run("1.1.20", &m, &c);
        assert_eq!(i.state, UpdateState::Error);
        assert_eq!(i.required, None);
    }

    #[test]
    fn apply_updates_the_status_and_respects_none_for_required() {
        let mut status = UpdaterStatus::new("1.1.20", DEFAULT_CHANNEL);
        status.required = true;
        let at = DateTime::from_timestamp(1_700_000_000, 0).unwrap();

        let stale = interpret(
            &Decision::Stale {
                pub_date: at,
                last_accepted: at,
            },
            &manifest("1.1.21", None),
            &v("1.1.20"),
        );
        status.apply(&stale, at);
        assert!(status.required, "stale says nothing about the kill switch");
        assert_eq!(status.last_check_at, Some(at));

        status.apply(&nothing_to_do(Some(false)), at);
        assert!(!status.required);
        assert_eq!(status.state, UpdateState::UpToDate);
    }

    #[test]
    fn an_error_after_discovery_keeps_the_offer_for_a_retry() {
        let mut status = UpdaterStatus::new("1.1.20", DEFAULT_CHANNEL);
        let at = DateTime::from_timestamp(1_700_000_000, 0).unwrap();
        status.apply(&run("1.1.20", &manifest("1.1.21", None), &ctx()), at);
        status.set_downloading(DownloadProgress {
            downloaded: 5,
            total: Some(10),
        });
        status.set_error(UpdateError::new(ErrorStage::Download, "connection reset"));
        assert_eq!(status.state, UpdateState::Error);
        assert!(status.available.is_some(), "retry target kept");
        assert!(status.progress.is_none());

        status.set_checking();
        assert!(status.error.is_none());
    }

    #[test]
    fn transitions_clear_what_no_longer_applies() {
        let mut status = UpdaterStatus::new("1.1.20", DEFAULT_CHANNEL);
        status.set_installing(vec![BusyReason::MotionTransfer]);
        assert_eq!(status.waiting_for, [BusyReason::MotionTransfer]);
        status.set_downloading(DownloadProgress {
            downloaded: 0,
            total: None,
        });
        assert!(status.waiting_for.is_empty());
        status.set_not_configured(NotConfiguredReason::EmptyPubkey);
        assert_eq!(status.state, UpdateState::NotConfigured);
        assert!(status.progress.is_none() && status.available.is_none());
        status.set_checking();
        assert!(status.not_configured_reason.is_none());
    }

    #[test]
    fn errors_attribute_the_first_endpoint_and_count_the_rest() {
        let failure = FetchFailure {
            attempts: vec![
                Attempt {
                    endpoint: "https://a.example.com/latest.json".into(),
                    stage: Stage::Tls,
                    detail: "certificate expired".into(),
                    elapsed_ms: 42,
                },
                Attempt {
                    endpoint: "https://b.example.com/latest.json".into(),
                    stage: Stage::Dns,
                    detail: "no such host".into(),
                    elapsed_ms: 7,
                },
            ],
        };
        let error = UpdateError::from_failure(&failure);
        assert_eq!(
            error.endpoint.as_deref(),
            Some("https://a.example.com/latest.json")
        );
        assert_eq!(error.stage, ErrorStage::Tls);
        assert_eq!(error.elapsed_ms, 42);
        assert_eq!(
            error.detail,
            "certificate expired; 1 other endpoint(s) also failed"
        );

        let single = UpdateError::from_failure(&FetchFailure {
            attempts: vec![failure.attempts[1].clone()],
        });
        assert_eq!(single.detail, "no such host");

        let none = UpdateError::from_failure(&FetchFailure { attempts: vec![] });
        assert_eq!(none.stage, ErrorStage::Config);
        assert!(none.endpoint.is_none());
    }

    #[test]
    fn every_fetch_stage_maps_to_the_same_named_error_stage() {
        for (stage, expected) in [
            (Stage::Dns, "dns"),
            (Stage::Tcp, "tcp"),
            (Stage::Tls, "tls"),
            (Stage::Http, "http"),
            (Stage::Manifest, "manifest"),
            (Stage::Signature, "signature"),
        ] {
            let error_stage: ErrorStage = stage.into();
            assert_eq!(serde_json::to_value(error_stage).unwrap(), expected);
            assert_eq!(stage.as_str(), expected);
        }
    }

    #[test]
    fn progress_fraction() {
        let p = |downloaded, total| DownloadProgress { downloaded, total }.fraction();
        assert_eq!(p(50, Some(200)), Some(0.25));
        assert_eq!(p(300, Some(200)), Some(1.0));
        assert_eq!(p(5, None), None);
        assert_eq!(p(5, Some(0)), None);
    }

    #[test]
    fn json_is_camel_case_with_string_enums() {
        let mut status = UpdaterStatus::new("1.1.20", DEFAULT_CHANNEL);
        status.set_not_configured(NotConfiguredReason::NoEndpoints);
        let json = serde_json::to_value(&status).unwrap();
        assert_eq!(json["state"], "notConfigured");
        assert_eq!(json["currentVersion"], "1.1.20");
        assert_eq!(json["notConfiguredReason"], "noEndpoints");
        assert_eq!(json["required"], false);
        assert!(json["error"].is_null() && json["safeMode"].is_null());
    }

    // --- check progress -------------------------------------------------------------------

    #[test]
    fn check_progress_numbers_endpoints_from_one_and_calls_later_ones_a_fallback() {
        let timeout = Duration::from_secs(20);
        let first = CheckProgress::from_step(
            &FetchStep::Contacting {
                index: 0,
                endpoint: "https://a.example.com/acc/latest.json?token=x",
            },
            3,
            timeout,
            Duration::from_millis(5),
        );
        assert_eq!(
            first,
            CheckProgress {
                phase: CheckPhase::Contacting,
                host: Some("a.example.com".into()),
                index: 1,
                total: 3,
                failed_stage: None,
                elapsed_ms: 5,
                timeout_ms: 20_000,
            }
        );

        let second = CheckProgress::from_step(
            &FetchStep::Contacting {
                index: 1,
                endpoint: "http://127.0.0.1:8080/latest.json",
            },
            3,
            timeout,
            Duration::from_millis(20_010),
        );
        assert_eq!(second.phase, CheckPhase::Fallback);
        assert_eq!(second.index, 2);
        assert_eq!(second.host.as_deref(), Some("127.0.0.1:8080"));

        let verifying = CheckProgress::from_step(
            &FetchStep::Verifying {
                index: 1,
                endpoint: "https://b.example.com/latest.json",
            },
            3,
            timeout,
            Duration::ZERO,
        );
        assert_eq!(verifying.phase, CheckPhase::Verifying);
        let done = CheckProgress::from_step(
            &FetchStep::Done {
                index: 1,
                endpoint: "https://b.example.com/latest.json",
            },
            3,
            timeout,
            Duration::ZERO,
        );
        assert_eq!(done.phase, CheckPhase::Done);
    }

    #[test]
    fn a_failed_attempt_carries_its_stage_and_the_host_only() {
        let attempt = Attempt {
            endpoint: "https://a.example.com:8443/latest.json".into(),
            stage: Stage::Tls,
            detail: "certificate expired".into(),
            elapsed_ms: 40,
        };
        let failed = CheckProgress::from_step(
            &FetchStep::Failed {
                index: 0,
                attempt: &attempt,
            },
            2,
            Duration::from_secs(20),
            Duration::from_millis(41),
        );
        assert_eq!(failed.phase, CheckPhase::AttemptFailed);
        assert_eq!(failed.failed_stage, Some(ErrorStage::Tls));
        assert_eq!(failed.host.as_deref(), Some("a.example.com:8443"));
        assert_eq!(endpoint_host("not a url"), None);
    }

    #[test]
    fn a_cancelled_check_shows_no_error_and_returns_to_idle_or_the_standing_offer() {
        let mut status = UpdaterStatus::new("1.1.19", "stable");
        status.set_checking();
        status.set_check_cancelled();
        assert_eq!(status.state, UpdateState::Idle);
        assert!(status.error.is_none());

        status.available = Some(AvailableUpdate {
            version: "1.1.20".into(),
            notes: None,
            force: false,
            kind: AvailableKind::Update,
            pub_date: None,
        });
        status.set_checking();
        status.set_check_cancelled();
        assert_eq!(status.state, UpdateState::Available);
        assert!(status.error.is_none());
    }
}
