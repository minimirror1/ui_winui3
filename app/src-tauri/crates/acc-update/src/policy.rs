//! `decide`: what a client at `current` should do about a (verified) manifest.
//!
//! Pure and deterministic: the same inputs always give the same [`Decision`], so the app, the
//! launcher and the tests can never disagree. Checks run in this order, first hit wins:
//!
//! 1. **Stale** — `pub_date` older than the last accepted one (replayed manifest). Nothing in a
//!    stale manifest is acted on, not even its kill switch.
//! 2. **Channel** — `acc.channel` set and different from the client's.
//! 3. **Kill switch** — `acc.kill_switch` and the client is in [`KILL_SWITCH_SCOPE`] (today: *below*
//!    `version`): stop, update required. A client already at or above `version` is not stopped, so to
//!    retire a bad build N you publish the fixed build as `version`, then set the switch.
//! 4. **Rollback request** — the client asked (crash loop, or explicitly) to go back.
//! 5. **Up to date** — `version` is not newer than the client (build metadata is ignored).
//!    The manifest's own `version` never causes a downgrade.
//! 6. **Platform** — an update exists but not for this platform/installer.
//! 7. **Forced** — client below `acc.min_version`, or `acc.force`: install regardless of rollout.
//! 8. **Rollout** — a deterministic per-PC bucket in 0..=99 against `acc.rollout_percent`.

use chrono::{DateTime, Utc};
use semver::Version;
use sha2::{Digest, Sha256};

use crate::manifest::{AccBlock, Manifest};
use crate::signature::check_not_stale;

/// Which clients a set `acc.kill_switch` stops.
///
/// The scope is one decision, kept in one place: [`KILL_SWITCH_SCOPE`] is what [`decide`] uses, and
/// [`decide_with_scope`] takes it as a parameter so both behaviours stay tested. Flipping the
/// behaviour is a one-line change to that constant.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum KillSwitchScope {
    /// Only clients older than the manifest's `version`. A client already on the fixed build is not
    /// stopped, so a switch published together with the fix never locks out the fleet that has it.
    BelowManifestVersion,
    /// Every client, including one already at (or above) the manifest's `version`. For a build that
    /// must stop everywhere; the target is then the manifest's own release, which an up-to-date
    /// client cannot install, so it stays stopped until a newer `version` is published.
    AllClients,
}

/// The scope [`decide`] applies. See [`KillSwitchScope`].
pub const KILL_SWITCH_SCOPE: KillSwitchScope = KillSwitchScope::BelowManifestVersion;

impl KillSwitchScope {
    /// Whether a set kill switch stops a client for which `manifest_is_newer` says whether the
    /// manifest's `version` is newer than the client's.
    fn stops(self, manifest_is_newer: bool) -> bool {
        match self {
            KillSwitchScope::BelowManifestVersion => manifest_is_newer,
            KillSwitchScope::AllClients => true,
        }
    }
}

/// Why the client is asking to go backwards, if it is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum RollbackRequest {
    #[default]
    None,
    /// The launcher's crash counter fired for the running version: prefer a newer fix, else
    /// fall back to `acc.previous`.
    CrashLoop,
    /// An operator or user asked to go back: `acc.previous` or nothing.
    Explicit,
}

/// Everything about this install the decision depends on.
#[derive(Debug, Clone)]
pub struct ClientContext {
    /// The client's channel; compared to `acc.channel` ignoring ASCII case.
    pub channel: String,
    /// Stable per-PC identifier, the rollout bucket's input. An empty id is legal but puts every
    /// such PC in the same bucket.
    pub pc_id: String,
    /// Tauri target without installer, e.g. `windows-x86_64`.
    pub platform_key: String,
    /// Installer kind (`nsis`, `msi`) for the `{platform}-{installer}` lookup, if known.
    pub installer: Option<String>,
    pub rollback: RollbackRequest,
    /// `pub_date` of the newest manifest this install ever accepted.
    pub last_accepted_pub_date: Option<DateTime<Utc>>,
}

/// An artifact to install: everything [`crate::signature::verify_artifact`] needs besides the bytes.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UpdateTarget {
    pub version: Version,
    pub url: String,
    /// Tauri's encoding (base64 of the `.sig` file text).
    pub signature: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum UpdateReason {
    /// A newer release inside this PC's rollout share.
    Newer,
    BelowMinVersion,
    ForcedByManifest,
    /// Crash loop and a newer release exists: take the fix instead of going back.
    CrashLoopFix,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Decision {
    UpToDate,
    Update {
        target: UpdateTarget,
        /// Install without asking the user.
        force: bool,
        reason: UpdateReason,
    },
    /// Go back to `acc.previous`. The only way a client ever installs an older version.
    Rollback {
        target: UpdateTarget,
    },
    /// Stop background work and require an update. `target` is `None` when the manifest has no
    /// artifact for this platform.
    KillSwitch {
        target: Option<UpdateTarget>,
    },
    /// A newer release exists but this PC's bucket is outside the rollout share.
    NotInRollout {
        bucket: u8,
        percent: u8,
        version: Version,
    },
    ChannelMismatch {
        manifest: String,
        client: String,
    },
    /// No artifact for this platform; `tried` lists the Tauri target keys looked up.
    NoPlatform {
        tried: Vec<String>,
    },
    Stale {
        pub_date: DateTime<Utc>,
        last_accepted: DateTime<Utc>,
    },
    /// A rollback was requested but `acc.previous` is absent or not older than the client.
    RollbackUnavailable,
}

pub fn decide(current: &Version, manifest: &Manifest, ctx: &ClientContext) -> Decision {
    decide_with_scope(current, manifest, ctx, KILL_SWITCH_SCOPE)
}

/// [`decide`] with an explicit [`KillSwitchScope`].
pub fn decide_with_scope(
    current: &Version,
    manifest: &Manifest,
    ctx: &ClientContext,
    kill_switch_scope: KillSwitchScope,
) -> Decision {
    if let Err(stale) = check_not_stale(manifest.pub_date, ctx.last_accepted_pub_date) {
        return Decision::Stale {
            pub_date: stale.pub_date,
            last_accepted: stale.last_accepted,
        };
    }

    let acc = manifest.acc.as_ref();

    if let Some(channel) = acc.and_then(|a| a.channel.as_deref()) {
        if !channel.eq_ignore_ascii_case(&ctx.channel) {
            return Decision::ChannelMismatch {
                manifest: channel.to_owned(),
                client: ctx.channel.clone(),
            };
        }
    }

    let newer = manifest.version.cmp_precedence(current).is_gt();
    let platform = manifest.platform_for(&ctx.platform_key, ctx.installer.as_deref());
    let target = platform.as_ref().ok().map(|(_, entry)| UpdateTarget {
        version: manifest.version.clone(),
        url: entry.url.clone(),
        signature: entry.signature.clone(),
    });

    if acc.is_some_and(|a| a.kill_switch) && kill_switch_scope.stops(newer) {
        return Decision::KillSwitch { target };
    }

    match ctx.rollback {
        RollbackRequest::None => {}
        RollbackRequest::CrashLoop => {
            if let (true, Some(target)) = (newer, target.clone()) {
                return Decision::Update {
                    target,
                    force: true,
                    reason: UpdateReason::CrashLoopFix,
                };
            }
            return rollback(current, acc);
        }
        RollbackRequest::Explicit => return rollback(current, acc),
    }

    if !newer {
        return Decision::UpToDate;
    }
    let Some(target) = target else {
        return Decision::NoPlatform {
            tried: platform.err().unwrap_or_default(),
        };
    };

    let below_min = acc
        .and_then(|a| a.min_version.as_ref())
        .is_some_and(|min| current.cmp_precedence(min).is_lt());
    if below_min {
        return forced(target, UpdateReason::BelowMinVersion);
    }
    if acc.is_some_and(|a| a.force) {
        return forced(target, UpdateReason::ForcedByManifest);
    }

    let percent = acc.map_or(100, |a| a.rollout_percent);
    let bucket = rollout_bucket(&ctx.pc_id, &manifest.version);
    if bucket < percent {
        Decision::Update {
            target,
            force: false,
            reason: UpdateReason::Newer,
        }
    } else {
        Decision::NotInRollout {
            bucket,
            percent,
            version: manifest.version.clone(),
        }
    }
}

fn forced(target: UpdateTarget, reason: UpdateReason) -> Decision {
    Decision::Update {
        target,
        force: true,
        reason,
    }
}

fn rollback(current: &Version, acc: Option<&AccBlock>) -> Decision {
    match acc.and_then(|a| a.previous.as_ref()) {
        Some(previous) if previous.version.cmp_precedence(current).is_lt() => Decision::Rollback {
            target: UpdateTarget {
                version: previous.version.clone(),
                url: previous.url.clone(),
                signature: previous.signature.clone(),
            },
        },
        _ => Decision::RollbackUnavailable,
    }
}

/// The PC's rollout bucket for a release, 0..=99: the first 8 bytes of
/// `SHA-256(pc_id | 0x00 | version)` as a big-endian integer, modulo 100.
///
/// Hashing the version in means each release draws a fresh cohort, so the same PCs are not always
/// the first to receive everything. The algorithm is part of the contract (a server-side rollout
/// must reproduce it), which is why a golden value is pinned in the tests.
pub fn rollout_bucket(pc_id: &str, version: &Version) -> u8 {
    let mut hasher = Sha256::new();
    hasher.update(pc_id.as_bytes());
    hasher.update([0u8]);
    hasher.update(version.to_string().as_bytes());
    let digest = hasher.finalize();
    let head = u64::from_be_bytes(digest[..8].try_into().expect("sha256 digest is 32 bytes"));
    (head % 100) as u8
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testkit::manifest_json;
    use serde_json::{json, Value};

    fn v(s: &str) -> Version {
        Version::parse(s).unwrap()
    }

    fn manifest(version: &str, acc: Option<Value>) -> Manifest {
        Manifest::parse(manifest_json(version, acc).to_string().as_bytes()).unwrap()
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

    fn acc(extra: Value) -> Option<Value> {
        let mut base = json!({"schema": 1});
        for (k, val) in extra.as_object().unwrap() {
            base[k] = val.clone();
        }
        Some(base)
    }

    fn previous(version: &str) -> Value {
        json!({"version": version, "url": "https://updates.example.com/prev/setup.exe", "signature": "cHJldg=="})
    }

    /// A PC id whose bucket for 1.1.20 is the requested value, found by search so the rollout rows
    /// stay readable and independent of any one hash output.
    fn pc_in_bucket(version: &Version, want: impl Fn(u8) -> bool) -> String {
        (0..10_000)
            .map(|n| format!("pc-{n}"))
            .find(|id| want(rollout_bucket(id, version)))
            .unwrap()
    }

    fn is_update(d: &Decision, force: bool, reason: UpdateReason, version: &str) -> bool {
        matches!(d, Decision::Update { target, force: f, reason: r }
            if *f == force && *r == reason && target.version == v(version))
    }

    #[test]
    fn version_comparison_table() {
        let rows = [
            ("1.1.19", "1.1.20", true),
            ("1.1.20", "1.1.20", false),
            ("1.1.21", "1.1.20", false), // the manifest never downgrades
            ("1.1.20-rc.1", "1.1.20", true), // a prerelease is older than its release
            ("1.1.20", "1.1.20-rc.1", false),
            ("1.1.9", "1.1.10", true),       // numeric, not lexicographic
            ("1.1.20+a", "1.1.20+b", false), // build metadata does not order releases
        ];
        for (current, published, update) in rows {
            let d = decide(&v(current), &manifest(published, None), &ctx());
            if update {
                assert!(
                    is_update(&d, false, UpdateReason::Newer, published),
                    "{current}->{published}: {d:?}"
                );
            } else {
                assert_eq!(d, Decision::UpToDate, "{current}->{published}");
            }
        }
    }

    #[test]
    fn plain_tauri_manifest_without_acc_just_updates() {
        let d = decide(&v("1.1.19"), &manifest("1.1.20", None), &ctx());
        match d {
            Decision::Update {
                target,
                force: false,
                reason: UpdateReason::Newer,
            } => {
                assert_eq!(target.version, v("1.1.20"));
                assert_eq!(
                    target.url,
                    "https://updates.example.com/acc/stable/setup.exe"
                );
                assert_eq!(target.signature, "c2ln");
            }
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn stale_manifest_is_refused_before_anything_else() {
        let m = manifest(
            "1.1.20",
            acc(json!({"kill_switch": true, "channel": "canary"})),
        );
        let mut c = ctx();
        c.last_accepted_pub_date = Some("2026-11-21T00:00:00Z".parse().unwrap());
        let d = decide(&v("1.1.19"), &m, &c);
        assert!(matches!(d, Decision::Stale { .. }), "{d:?}");

        // Equal pub_date is the same manifest again, not a replay.
        c.last_accepted_pub_date = Some(m.pub_date);
        assert!(!matches!(
            decide(&v("1.1.19"), &m, &c),
            Decision::Stale { .. }
        ));
    }

    #[test]
    fn channel_must_match_ignoring_case_and_is_checked_before_the_kill_switch() {
        let m = manifest(
            "1.1.20",
            acc(json!({"channel": "canary", "kill_switch": true})),
        );
        let d = decide(&v("1.1.19"), &m, &ctx());
        assert_eq!(
            d,
            Decision::ChannelMismatch {
                manifest: "canary".into(),
                client: "stable".into()
            }
        );

        let mut c = ctx();
        c.channel = "Canary".into();
        assert!(matches!(
            decide(&v("1.1.19"), &m, &c),
            Decision::KillSwitch { .. }
        ));

        // No channel in the manifest: no restriction.
        let open = manifest("1.1.20", acc(json!({})));
        assert!(matches!(
            decide(&v("1.1.19"), &open, &ctx()),
            Decision::Update { .. }
        ));
    }

    #[test]
    fn kill_switch_stops_clients_below_version_only() {
        let m = manifest(
            "1.1.21",
            acc(json!({"kill_switch": true, "rollout_percent": 0})),
        );

        // Below: stopped, pointed at the fix, and rollout does not matter.
        match decide(&v("1.1.20"), &m, &ctx()) {
            Decision::KillSwitch { target: Some(t) } => assert_eq!(t.version, v("1.1.21")),
            other => panic!("{other:?}"),
        }
        // At or above `version`: not stopped.
        assert_eq!(decide(&v("1.1.21"), &m, &ctx()), Decision::UpToDate);
        assert_eq!(decide(&v("1.1.22"), &m, &ctx()), Decision::UpToDate);
    }

    #[test]
    fn kill_switch_without_a_platform_artifact_still_stops() {
        let m = manifest("1.1.21", acc(json!({"kill_switch": true})));
        let mut c = ctx();
        c.platform_key = "linux-x86_64".into();
        assert_eq!(
            decide(&v("1.1.20"), &m, &c),
            Decision::KillSwitch { target: None }
        );
    }

    #[test]
    fn kill_switch_outranks_a_rollback_request() {
        let m = manifest(
            "1.1.21",
            acc(json!({"kill_switch": true, "previous": previous("1.1.20")})),
        );
        let mut c = ctx();
        c.rollback = RollbackRequest::Explicit;
        assert!(matches!(
            decide(&v("1.1.21-rc.1"), &m, &c),
            Decision::KillSwitch { .. }
        ));
    }

    #[test]
    fn the_shipped_kill_switch_scope_is_below_manifest_version() {
        // Pinned so that flipping KILL_SWITCH_SCOPE is a deliberate, test-visible change.
        assert_eq!(KILL_SWITCH_SCOPE, KillSwitchScope::BelowManifestVersion);
    }

    #[test]
    fn kill_switch_scope_table() {
        let m = manifest("1.1.21", acc(json!({"kill_switch": true})));
        let rows = [
            // (scope, client, stopped)
            (KillSwitchScope::BelowManifestVersion, "1.1.20", true),
            (KillSwitchScope::BelowManifestVersion, "1.1.21", false),
            (KillSwitchScope::BelowManifestVersion, "1.1.22", false),
            (KillSwitchScope::AllClients, "1.1.20", true),
            (KillSwitchScope::AllClients, "1.1.21", true),
            (KillSwitchScope::AllClients, "1.1.22", true),
        ];
        for (scope, client, stopped) in rows {
            let d = decide_with_scope(&v(client), &m, &ctx(), scope);
            assert_eq!(
                matches!(d, Decision::KillSwitch { .. }),
                stopped,
                "{scope:?} {client}: {d:?}"
            );
        }
    }

    #[test]
    fn all_clients_scope_still_points_at_the_manifest_release() {
        let m = manifest("1.1.21", acc(json!({"kill_switch": true})));
        match decide_with_scope(&v("1.1.22"), &m, &ctx(), KillSwitchScope::AllClients) {
            Decision::KillSwitch { target: Some(t) } => assert_eq!(t.version, v("1.1.21")),
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn scope_does_not_matter_while_the_switch_is_off() {
        let m = manifest("1.1.21", acc(json!({})));
        for scope in [
            KillSwitchScope::BelowManifestVersion,
            KillSwitchScope::AllClients,
        ] {
            assert_eq!(
                decide_with_scope(&v("1.1.21"), &m, &ctx(), scope),
                Decision::UpToDate
            );
        }
    }

    #[test]
    fn a_stale_manifest_never_trips_the_kill_switch_in_either_scope() {
        let m = manifest("1.1.21", acc(json!({"kill_switch": true})));
        let mut c = ctx();
        c.last_accepted_pub_date = Some(m.pub_date + chrono::Duration::days(1));
        for scope in [
            KillSwitchScope::BelowManifestVersion,
            KillSwitchScope::AllClients,
        ] {
            assert!(matches!(
                decide_with_scope(&v("1.1.20"), &m, &c, scope),
                Decision::Stale { .. }
            ));
        }
    }

    #[test]
    fn min_version_forces_regardless_of_rollout() {
        let m = manifest(
            "1.1.20",
            acc(json!({"min_version": "1.1.18", "rollout_percent": 0})),
        );
        let below = decide(&v("1.1.17"), &m, &ctx());
        assert!(
            is_update(&below, true, UpdateReason::BelowMinVersion, "1.1.20"),
            "{below:?}"
        );

        // At min_version the rollout applies again (0% => nobody).
        let at = decide(&v("1.1.18"), &m, &ctx());
        assert!(
            matches!(at, Decision::NotInRollout { percent: 0, .. }),
            "{at:?}"
        );
    }

    #[test]
    fn force_flag_overrides_rollout_and_min_version_wins_the_reason() {
        let m = manifest("1.1.20", acc(json!({"force": true, "rollout_percent": 0})));
        let d = decide(&v("1.1.19"), &m, &ctx());
        assert!(
            is_update(&d, true, UpdateReason::ForcedByManifest, "1.1.20"),
            "{d:?}"
        );

        let both = manifest(
            "1.1.20",
            acc(json!({"force": true, "min_version": "1.1.19"})),
        );
        let d = decide(&v("1.1.18"), &both, &ctx());
        assert!(
            is_update(&d, true, UpdateReason::BelowMinVersion, "1.1.20"),
            "{d:?}"
        );

        // Force on a client that is already current changes nothing.
        assert_eq!(decide(&v("1.1.20"), &m, &ctx()), Decision::UpToDate);
    }

    #[test]
    fn rollout_table() {
        let version = v("1.1.20");
        let inside = pc_in_bucket(&version, |b| b < 10);
        let outside = pc_in_bucket(&version, |b| b >= 10);
        let edge = pc_in_bucket(&version, |b| b == 49);

        let rows: [(&str, &str, u8, bool); 7] = [
            ("in 10%", &inside, 10, true),
            ("out of 10%", &outside, 10, false),
            ("100% takes everyone", &outside, 100, true),
            ("0% takes nobody", &inside, 0, false),
            ("bucket 49 is in 50%", &edge, 50, true),
            ("bucket 49 is out of 49%", &edge, 49, false),
            ("1% still excludes most", &outside, 1, false),
        ];
        for (name, pc, percent, expect_update) in rows {
            let m = manifest("1.1.20", acc(json!({"rollout_percent": percent})));
            let mut c = ctx();
            c.pc_id = pc.to_owned();
            let d = decide(&v("1.1.19"), &m, &c);
            if expect_update {
                assert!(
                    is_update(&d, false, UpdateReason::Newer, "1.1.20"),
                    "{name}: {d:?}"
                );
            } else {
                let bucket = rollout_bucket(pc, &version);
                assert_eq!(
                    d,
                    Decision::NotInRollout {
                        bucket,
                        percent,
                        version: version.clone()
                    },
                    "{name}"
                );
            }
        }
    }

    #[test]
    fn bucket_is_pinned_deterministic_and_roughly_uniform() {
        // Golden value computed independently with Python's hashlib:
        // `int.from_bytes(sha256(b'pc-001\x001.1.20').digest()[:8], 'big') % 100`.
        // A change here changes who gets a staged release first.
        assert_eq!(rollout_bucket("pc-001", &v("1.1.20")), 24);
        assert_eq!(
            rollout_bucket("pc-001", &v("1.1.20")),
            rollout_bucket("pc-001", &v("1.1.20"))
        );

        let ids = (0..10_000).map(|n| format!("pc-{n:05}"));
        let mut hist = [0u32; 100];
        for id in ids {
            hist[rollout_bucket(&id, &v("1.1.20")) as usize] += 1;
        }
        let in_ten_percent: u32 = hist[..10].iter().sum();
        assert!(
            (800..=1200).contains(&in_ten_percent),
            "10% cohort has {in_ten_percent} of 10000"
        );
        assert!(hist.iter().all(|&n| (40..=170).contains(&n)), "{hist:?}");
    }

    #[test]
    fn each_release_draws_its_own_cohort() {
        let differing = (0..200)
            .map(|n| format!("pc-{n}"))
            .filter(|id| rollout_bucket(id, &v("1.1.20")) != rollout_bucket(id, &v("1.1.21")))
            .count();
        assert!(
            differing > 150,
            "only {differing}/200 PCs moved bucket between releases"
        );
    }

    #[test]
    fn no_platform_entry_reports_the_keys_tried() {
        let mut c = ctx();
        c.platform_key = "linux-x86_64".into();
        c.installer = Some("deb".into());
        let d = decide(&v("1.1.19"), &manifest("1.1.20", None), &c);
        assert_eq!(
            d,
            Decision::NoPlatform {
                tried: vec!["linux-x86_64-deb".into(), "linux-x86_64".into()]
            }
        );

        // Nothing to install, so a missing platform is irrelevant when already current.
        assert_eq!(
            decide(&v("1.1.20"), &manifest("1.1.20", None), &c),
            Decision::UpToDate
        );
    }

    #[test]
    fn explicit_rollback_goes_only_to_previous() {
        let m = manifest("1.1.20", acc(json!({"previous": previous("1.1.19")})));
        let mut c = ctx();
        c.rollback = RollbackRequest::Explicit;

        // 1.1.20 is newer than a 1.1.18 client, but an explicit rollback never moves forward.
        assert_eq!(decide(&v("1.1.18"), &m, &c), Decision::RollbackUnavailable);
        // A prerelease of the newest version is still above `previous`, so that is a real rollback.
        assert!(matches!(
            decide(&v("1.1.20-rc.1"), &m, &c),
            Decision::Rollback { .. }
        ));
        match decide(&v("1.1.20"), &m, &c) {
            Decision::Rollback { target } => {
                assert_eq!(target.version, v("1.1.19"));
                assert_eq!(target.url, "https://updates.example.com/prev/setup.exe");
                assert_eq!(target.signature, "cHJldg==");
            }
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn rollback_needs_a_previous_that_is_older_than_the_client() {
        let mut c = ctx();
        c.rollback = RollbackRequest::Explicit;
        let with_previous = manifest("1.1.20", acc(json!({"previous": previous("1.1.19")})));
        let without = manifest("1.1.20", None);

        assert_eq!(
            decide(&v("1.1.19"), &with_previous, &c),
            Decision::RollbackUnavailable
        ); // already there
        assert_eq!(
            decide(&v("1.1.18"), &with_previous, &c),
            Decision::RollbackUnavailable
        ); // would be an upgrade
        assert_eq!(
            decide(&v("1.1.20"), &without, &c),
            Decision::RollbackUnavailable
        );
    }

    #[test]
    fn crash_loop_prefers_a_newer_fix_then_previous_then_gives_up() {
        let mut c = ctx();
        c.rollback = RollbackRequest::CrashLoop;
        let with_previous =
            |version| manifest(version, acc(json!({"previous": previous("1.1.19")})));

        // A newer release exists: install it, forced, even outside the rollout share.
        let m = manifest(
            "1.1.21",
            acc(json!({"previous": previous("1.1.19"), "rollout_percent": 0})),
        );
        let d = decide(&v("1.1.20"), &m, &c);
        assert!(
            is_update(&d, true, UpdateReason::CrashLoopFix, "1.1.21"),
            "{d:?}"
        );

        // Crash-looping on the newest release: go back.
        assert!(matches!(
            decide(&v("1.1.20"), &with_previous("1.1.20"), &c),
            Decision::Rollback { .. }
        ));

        // The fix has no artifact for this platform: fall back to previous.
        let mut other_platform = c.clone();
        other_platform.platform_key = "linux-x86_64".into();
        assert!(matches!(
            decide(&v("1.1.20"), &with_previous("1.1.21"), &other_platform),
            Decision::Rollback { .. }
        ));

        // Crash-looping on the newest release with no `previous` published: nowhere to go.
        assert_eq!(
            decide(&v("1.1.20"), &manifest("1.1.20", None), &c),
            Decision::RollbackUnavailable
        );
    }

    #[test]
    fn rollback_flag_does_not_leak_into_the_normal_path() {
        // With no request, `previous` is inert: a client never downgrades on its own.
        let m = manifest("1.1.20", acc(json!({"previous": previous("1.1.19")})));
        assert_eq!(decide(&v("1.1.20"), &m, &ctx()), Decision::UpToDate);
        assert_eq!(decide(&v("1.1.25"), &m, &ctx()), Decision::UpToDate);
    }
}
