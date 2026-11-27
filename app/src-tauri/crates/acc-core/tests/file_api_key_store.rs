//! The non-Windows persistent API key store (`secret/file.rs`).
//!
//! Every test runs in its own temp directory with an explicit machine binding: no test reads
//! `/etc/machine-id`, a real user data directory, or any OS keyring. The keys are dummies.
#![cfg(unix)]

use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::Path;

use acc_core::secret::{
    ApiKeyError, ApiKeyStore, FileApiKeyStore, KeyringApiKeyStore, API_KEY_FILE, INSTALL_KEY_FILE,
    SECRETS_DIR,
};

const MACHINE: &[u8] = b"test-machine-0001";
const KEY: &str = "dummy-key-0123456789abcdef";

fn store(dir: &Path) -> FileApiKeyStore {
    FileApiKeyStore::with_machine_binding(dir, MACHINE)
}

fn mode(path: &Path) -> u32 {
    fs::metadata(path).unwrap().permissions().mode() & 0o777
}

fn secrets(dir: &Path) -> std::path::PathBuf {
    dir.join(SECRETS_DIR)
}

#[test]
fn nothing_saved_loads_as_empty_and_creates_nothing() {
    let dir = tempfile::tempdir().unwrap();
    assert_eq!(store(dir.path()).load().unwrap(), "");
    assert!(!secrets(dir.path()).exists());
}

#[test]
fn save_new_instance_load_overwrite_then_blank_delete() {
    let dir = tempfile::tempdir().unwrap();

    store(dir.path()).save(&format!("  {KEY}\n")).unwrap();
    assert_eq!(
        store(dir.path()).load().unwrap(),
        KEY,
        "trimmed and persisted"
    );

    store(dir.path()).save("second-dummy").unwrap();
    assert_eq!(store(dir.path()).load().unwrap(), "second-dummy");

    store(dir.path()).save("   ").unwrap();
    assert!(!secrets(dir.path()).join(API_KEY_FILE).exists());
    assert_eq!(store(dir.path()).load().unwrap(), "");

    // Deleting again is not an error.
    store(dir.path()).save("").unwrap();
}

#[test]
fn the_keyring_store_persists_through_the_data_dir_constructor() {
    let dir = tempfile::tempdir().unwrap();
    // `with_data_dir` binds to the real machine-id, which is the same for both instances.
    KeyringApiKeyStore::with_data_dir(dir.path())
        .save(KEY)
        .unwrap();
    assert_eq!(
        KeyringApiKeyStore::with_data_dir(dir.path())
            .load()
            .unwrap(),
        KEY
    );
    KeyringApiKeyStore::with_data_dir(dir.path())
        .save("")
        .unwrap();
    assert_eq!(
        KeyringApiKeyStore::with_data_dir(dir.path())
            .load()
            .unwrap(),
        ""
    );
}

#[test]
fn without_a_data_dir_the_keyring_store_refuses_instead_of_pretending() {
    let store = KeyringApiKeyStore::new();
    assert!(matches!(store.load(), Err(ApiKeyError::Unavailable)));
    assert!(matches!(store.save(KEY), Err(ApiKeyError::Unavailable)));
}

#[test]
fn files_are_owner_only_and_hold_no_plaintext() {
    let dir = tempfile::tempdir().unwrap();
    store(dir.path()).save(KEY).unwrap();

    let secrets = secrets(dir.path());
    assert_eq!(mode(&secrets), 0o700);
    assert_eq!(mode(&secrets.join(API_KEY_FILE)), 0o600);
    assert_eq!(mode(&secrets.join(INSTALL_KEY_FILE)), 0o600);
    assert_eq!(fs::read(secrets.join(INSTALL_KEY_FILE)).unwrap().len(), 32);

    let blob = fs::read(secrets.join(API_KEY_FILE)).unwrap();
    assert!(!blob.windows(KEY.len()).any(|w| w == KEY.as_bytes()));
    // No temp files left behind.
    let names: Vec<_> = fs::read_dir(&secrets)
        .unwrap()
        .map(|e| e.unwrap().file_name().into_string().unwrap())
        .collect();
    assert_eq!(names.len(), 2, "{names:?}");
}

#[test]
fn loose_permissions_on_an_existing_store_are_tightened() {
    let dir = tempfile::tempdir().unwrap();
    store(dir.path()).save(KEY).unwrap();
    let secrets = secrets(dir.path());
    fs::set_permissions(&secrets, fs::Permissions::from_mode(0o755)).unwrap();
    fs::set_permissions(
        secrets.join(API_KEY_FILE),
        fs::Permissions::from_mode(0o644),
    )
    .unwrap();
    fs::set_permissions(
        secrets.join(INSTALL_KEY_FILE),
        fs::Permissions::from_mode(0o644),
    )
    .unwrap();

    assert_eq!(store(dir.path()).load().unwrap(), KEY);

    assert_eq!(mode(&secrets), 0o700);
    assert_eq!(mode(&secrets.join(API_KEY_FILE)), 0o600);
    assert_eq!(mode(&secrets.join(INSTALL_KEY_FILE)), 0o600);
}

#[test]
fn each_save_uses_a_fresh_nonce() {
    let dir = tempfile::tempdir().unwrap();
    let path = secrets(dir.path()).join(API_KEY_FILE);
    store(dir.path()).save(KEY).unwrap();
    let first = fs::read(&path).unwrap();
    store(dir.path()).save(KEY).unwrap();
    assert_ne!(first, fs::read(&path).unwrap());
}

fn assert_clean_crypto_error(result: Result<String, ApiKeyError>) {
    let error = result.expect_err("an undecryptable store must not load");
    assert!(matches!(error, ApiKeyError::Crypto(_)), "{error:?}");
    let shown = format!("{error} {error:?}");
    assert!(!shown.contains(KEY), "{shown}");
    assert!(!shown.contains("dummy"), "{shown}");
}

#[test]
fn a_corrupted_file_fails_cleanly_and_a_new_save_recovers() {
    let dir = tempfile::tempdir().unwrap();
    store(dir.path()).save(KEY).unwrap();
    let path = secrets(dir.path()).join(API_KEY_FILE);

    let mut blob = fs::read(&path).unwrap();
    let last = blob.len() - 1;
    blob[last] ^= 0x01;
    fs::write(&path, &blob).unwrap();
    assert_clean_crypto_error(store(dir.path()).load());

    fs::write(&path, b"dummy plain text, not ours").unwrap();
    assert_clean_crypto_error(store(dir.path()).load());

    fs::write(&path, b"").unwrap();
    assert_clean_crypto_error(store(dir.path()).load());

    store(dir.path()).save("recovered-dummy").unwrap();
    assert_eq!(store(dir.path()).load().unwrap(), "recovered-dummy");
}

#[test]
fn a_store_copied_to_another_machine_does_not_decrypt() {
    let dir = tempfile::tempdir().unwrap();
    store(dir.path()).save(KEY).unwrap();

    let elsewhere = FileApiKeyStore::with_machine_binding(dir.path(), b"other-machine".to_vec());
    assert_clean_crypto_error(elsewhere.load());

    // Re-entering the key on the new machine works.
    elsewhere.save(KEY).unwrap();
    assert_eq!(elsewhere.load().unwrap(), KEY);
}

#[test]
fn a_replaced_or_lost_install_key_fails_cleanly_and_save_regenerates_it() {
    let dir = tempfile::tempdir().unwrap();
    store(dir.path()).save(KEY).unwrap();
    let install = secrets(dir.path()).join(INSTALL_KEY_FILE);

    fs::write(&install, [0x42u8; 32]).unwrap();
    assert_clean_crypto_error(store(dir.path()).load());

    fs::write(&install, b"short").unwrap();
    assert_clean_crypto_error(store(dir.path()).load());

    fs::remove_file(&install).unwrap();
    assert_clean_crypto_error(store(dir.path()).load());

    store(dir.path()).save(KEY).unwrap();
    assert_eq!(fs::read(&install).unwrap().len(), 32);
    assert_eq!(mode(&install), 0o600);
    assert_eq!(store(dir.path()).load().unwrap(), KEY);
}

#[test]
fn a_symlinked_secrets_dir_is_refused() {
    let dir = tempfile::tempdir().unwrap();
    let target = tempfile::tempdir().unwrap();
    std::os::unix::fs::symlink(target.path(), secrets(dir.path())).unwrap();

    let error = store(dir.path())
        .save(KEY)
        .expect_err("symlink must be refused");
    assert!(matches!(error, ApiKeyError::Io { .. }), "{error:?}");
    assert!(!format!("{error}").contains(KEY));
    assert!(fs::read_dir(target.path()).unwrap().next().is_none());
}

#[test]
fn debug_output_never_shows_the_key_or_the_machine_binding() {
    let dir = tempfile::tempdir().unwrap();
    let store = store(dir.path());
    store.save(KEY).unwrap();
    let shown = format!(
        "{store:?} {:?}",
        KeyringApiKeyStore::with_data_dir(dir.path())
    );
    assert!(!shown.contains(KEY));
    assert!(!shown.contains("test-machine"));
}
