//! The release pipeline's own output, checked by the code the clients run.
//!
//! `tests/fixtures/tauri-signer/` holds manifests written by `scripts/release-tools/make-manifest.mjs` and
//! signed by the real `tauri signer sign` with a TEST-ONLY throwaway key (see the README there;
//! `app/src/test/release-manifest.test.ts` pins that the script still writes exactly these bytes).
//! So this proves the CI format end to end: the `.sig` as Tauri writes it (base64 of the minisign
//! text) and as CI publishes it (`latest.json.minisig`, decoded), the trusted comment, and that the
//! script's manifests pass this crate's parser, artifact check and policy.

use std::fs;
use std::path::PathBuf;

use acc_update::policy::{decide, ClientContext, Decision, RollbackRequest, UpdateReason};
use acc_update::signature::{
    open_manifest, verify_artifact, verify_manifest, SignatureError, SignedManifest, TrustedKeys,
};
use acc_update::Version;
use base64::engine::general_purpose::STANDARD;
use base64::Engine;

fn fixture(name: &str) -> Vec<u8> {
    let path: PathBuf = [
        env!("CARGO_MANIFEST_DIR"),
        "tests/fixtures/tauri-signer",
        name,
    ]
    .iter()
    .collect();
    fs::read(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()))
}

fn keys() -> TrustedKeys {
    TrustedKeys::parse(&[String::from_utf8(fixture("keys/test.key.pub")).unwrap()]).unwrap()
}

/// What CI uploads as `latest.json.minisig`: the decoded `tauri signer sign` output.
fn minisig(sig_file: &[u8]) -> Vec<u8> {
    STANDARD
        .decode(String::from_utf8_lossy(sig_file).trim())
        .unwrap()
}

fn open(name: &str) -> SignedManifest {
    let data = fixture(&format!("{name}.json"));
    let sig = minisig(&fixture(&format!("{name}.json.sig")));
    open_manifest(&data, Some(&sig), &keys()).unwrap()
}

fn ctx(channel: &str) -> ClientContext {
    ClientContext {
        channel: channel.into(),
        pc_id: "pc-1".into(),
        platform_key: "windows-x86_64".into(),
        installer: Some("nsis".into()),
        rollback: RollbackRequest::None,
        last_accepted_pub_date: None,
    }
}

#[test]
fn tauri_signer_output_verifies_both_as_written_and_as_published() {
    for name in ["stable-1.1.19", "canary", "stable"] {
        let data = fixture(&format!("{name}.json"));
        let sig_file = fixture(&format!("{name}.json.sig"));
        let decoded = minisig(&sig_file);
        let text = String::from_utf8(decoded.clone()).unwrap();

        // Prehashed (`ED`) minisign with Tauri's comments.
        assert!(text.starts_with("untrusted comment: signature from tauri secret key\nRUT"));
        assert!(text.contains("\ntrusted comment: timestamp:"));
        assert!(text.contains(&format!("\tfile:{name}.json")), "{text}");

        let as_written = verify_manifest(&data, Some(&sig_file), &keys()).unwrap();
        let as_published = verify_manifest(&data, Some(&decoded), &keys()).unwrap();
        assert_eq!(as_written, as_published);
        assert_eq!(as_published.to_string(), "E0EDF2519C1AAAF4");

        let mut tampered = data.clone();
        tampered[10] ^= 1;
        assert_eq!(
            verify_manifest(&tampered, Some(&decoded), &keys()),
            Err(SignatureError::Invalid {
                key_id: as_published
            })
        );
    }
}

#[test]
fn the_real_keys_do_not_accept_the_test_fixture() {
    let real = TrustedKeys::parse(acc_update::config::COMPILED_PUBKEYS).unwrap();
    let sig = minisig(&fixture("canary.json.sig"));
    assert!(matches!(
        verify_manifest(&fixture("canary.json"), Some(&sig), &real),
        Err(SignatureError::UnknownKey { .. })
    ));
}

#[test]
fn rc_release_manifest_offers_the_rc_to_canary_clients_only() {
    let canary = open("canary").manifest;
    let acc = canary.acc.as_ref().unwrap();
    assert_eq!(canary.version, Version::parse("1.1.20-rc.1").unwrap());
    assert_eq!(acc.channel.as_deref(), Some("canary"));
    assert_eq!(
        (acc.force, acc.kill_switch, acc.rollout_percent),
        (false, false, 100)
    );
    assert_eq!(acc.previous, None);
    assert_eq!(acc.endpoints, acc_update::endpoints::CANARY_ENDPOINTS);

    let current = Version::new(1, 1, 19);
    match decide(&current, &canary, &ctx("canary")) {
        Decision::Update {
            target,
            force: false,
            reason: UpdateReason::Newer,
        } => {
            assert_eq!(
                target.url,
                "https://github.com/minimirror1/acc-releases/releases/download/v1.1.20-rc.1/ACC_1.1.20-rc.1_x64-setup.exe"
            );
            // The installer signature, as `tauri build` writes it, is bound to the version.
            let verified = verify_artifact(
                &fixture("ACC_1.1.20-rc.1_x64-setup.exe"),
                &target.signature,
                &keys(),
                &target.version,
                true,
            )
            .unwrap();
            assert_eq!(verified.signed_version.as_deref(), Some("1.1.20-rc.1"));
        }
        other => panic!("{other:?}"),
    }
    assert!(matches!(
        decide(&current, &canary, &ctx("stable")),
        Decision::ChannelMismatch { .. }
    ));
}

#[test]
fn msi_installs_are_not_offered_the_nsis_installer() {
    let canary = open("canary").manifest;
    let mut msi = ctx("canary");
    msi.installer = Some("msi".into());
    assert!(matches!(
        decide(&Version::new(1, 1, 19), &canary, &msi),
        Decision::NoPlatform { .. }
    ));
}

#[test]
fn promoted_manifest_is_stable_with_rollout_min_version_and_previous() {
    let stable = open("stable").manifest;
    let canary = open("canary").manifest;
    let acc = stable.acc.as_ref().unwrap();
    assert_eq!(stable.version, canary.version);
    assert_eq!(stable.platforms, canary.platforms);
    assert!(
        stable.pub_date > canary.pub_date,
        "anti-replay needs a newer pub_date"
    );
    assert_eq!(acc.channel.as_deref(), Some("stable"));
    assert_eq!(acc.rollout_percent, 25);
    assert_eq!(acc.min_version, Some(Version::new(1, 1, 18)));
    assert_eq!(acc.endpoints, acc_update::endpoints::DEFAULT_ENDPOINTS);

    // `previous` is the stable release the promotion replaced, and still installs.
    let previous = acc.previous.as_ref().unwrap();
    let replaced = open("stable-1.1.19").manifest;
    let replaced_entry = &replaced.platforms["windows-x86_64-nsis"];
    assert_eq!(previous.version, Version::new(1, 1, 19));
    assert_eq!(previous.url, replaced_entry.url);
    assert_eq!(previous.signature, replaced_entry.signature);
    verify_artifact(
        &fixture("ACC_1.1.19_x64-setup.exe"),
        &previous.signature,
        &keys(),
        &previous.version,
        true,
    )
    .unwrap();

    // Below min_version: forced, whatever the rollout bucket.
    assert!(matches!(
        decide(&Version::new(1, 1, 17), &stable, &ctx("stable")),
        Decision::Update {
            force: true,
            reason: UpdateReason::BelowMinVersion,
            ..
        }
    ));
    // A crash-looping 1.1.20-rc.1 goes back to 1.1.19.
    let mut crashing = ctx("stable");
    crashing.rollback = RollbackRequest::CrashLoop;
    match decide(&stable.version, &stable, &crashing) {
        Decision::Rollback { target } => assert_eq!(target.version, Version::new(1, 1, 19)),
        other => panic!("{other:?}"),
    }
}
