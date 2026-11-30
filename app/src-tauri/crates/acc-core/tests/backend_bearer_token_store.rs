//! Audit I7: the backend bearer token is a secret and must never sit in `backend-settings.json`
//! in clear text. It lives in the same encrypted store as the API key, under its own identity.
//!
//! The `*_with` tests inject an in-memory (or deliberately failing) store. The default-store tests
//! are Unix-only: there `BackendSettings::save`/`load` use the encrypted file store under the
//! settings file's directory, which a temp dir isolates. On Windows the default store is the real
//! Credential Manager, which no test here touches. All token values are dummies.

use std::fs;
use std::path::Path;

use acc_core::secret::{ApiKeyError, ApiKeyStore, MemoryApiKeyStore};
use acc_core::settings::SettingsError;
use acc_core::BackendSettings;
use tempfile::TempDir;

const DUMMY: &str = "dummy-bearer-token-not-a-secret";
const LEGACY: &str = "legacy-secret";

fn settings_file(dir: &TempDir) -> std::path::PathBuf {
    dir.path().join("backend-settings.json")
}

fn token_in_json(path: &Path) -> Option<String> {
    let json = fs::read_to_string(path).expect("the settings file");
    let value: serde_json::Value = serde_json::from_str(&json).expect("valid JSON");
    value
        .get("backendBearerToken")
        .and_then(|token| token.as_str())
        .map(str::to_owned)
}

fn assert_no_plaintext(path: &Path, secret: &str) {
    let json = fs::read_to_string(path).expect("the settings file");
    assert!(
        !json.contains(secret),
        "plaintext token in {}",
        path.display()
    );
    let token = token_in_json(path);
    assert!(
        token.as_deref().is_none_or(str::is_empty),
        "backendBearerToken must be absent or empty"
    );
}

fn write_legacy_file(path: &Path, token: &str) -> String {
    let json = format!(
        r#"{{ "isBackendSyncEnabled": true, "backendBaseUrl": "https://example.invalid", "backendBearerToken": "{token}", "backendStoreId": "store-9", "backendSyncIntervalSeconds": 7 }}"#
    );
    fs::write(path, &json).expect("the legacy file");
    json
}

/// A store whose every call fails, standing in for a locked / broken credential store.
struct FailingStore;

impl ApiKeyStore for FailingStore {
    fn load(&self) -> Result<String, ApiKeyError> {
        Err(ApiKeyError::Unavailable)
    }

    fn save(&self, _: &str) -> Result<(), ApiKeyError> {
        Err(ApiKeyError::Unavailable)
    }
}

fn with_token(token: &str) -> BackendSettings {
    BackendSettings {
        bearer_token: token.to_owned(),
        store_id: "store-1".to_owned(),
        ..BackendSettings::default()
    }
}

// ── injected store ──────────────────────────────────────────────────────

/// (a) The token goes to the store; the JSON carries none.
#[test]
fn save_with_moves_the_token_into_the_store_not_the_json() {
    let dir = TempDir::new().unwrap();
    let path = settings_file(&dir);
    let store = MemoryApiKeyStore::new();

    with_token(DUMMY).save_with(&path, &store).expect("a save");

    assert_no_plaintext(&path, DUMMY);
    assert_eq!(store.load().unwrap(), DUMMY);
}

/// (b) A legacy clear-text token is read, moved into the store, and scrubbed from the file.
#[test]
fn a_legacy_token_is_migrated_into_the_store_and_scrubbed_from_the_file() {
    let dir = TempDir::new().unwrap();
    let path = settings_file(&dir);
    write_legacy_file(&path, LEGACY);
    let store = MemoryApiKeyStore::new();

    let (settings, recovery) = BackendSettings::load_reporting_with(&path, &store);

    assert!(recovery.is_none());
    assert_eq!(settings.bearer_token, LEGACY);
    assert_eq!(store.load().unwrap(), LEGACY);
    assert_no_plaintext(&path, LEGACY);
    // The rest of the file survives the rewrite.
    assert_eq!(settings.store_id, "store-9");
    let reloaded = BackendSettings::load_with(&path, &store);
    assert_eq!(reloaded, settings);
}

/// (b) If the store refuses the legacy token, the file is left exactly as it was so the token is
/// not lost, and the token is still usable for this session.
#[test]
fn a_failed_migration_leaves_the_legacy_file_untouched() {
    let dir = TempDir::new().unwrap();
    let path = settings_file(&dir);
    let original = write_legacy_file(&path, LEGACY);

    let (settings, recovery) = BackendSettings::load_reporting_with(&path, &FailingStore);

    assert!(recovery.is_none());
    assert_eq!(settings.bearer_token, LEGACY);
    assert_eq!(fs::read_to_string(&path).unwrap(), original);

    let settings = BackendSettings::load_with(&path, &FailingStore);
    assert_eq!(settings.bearer_token, LEGACY);
    assert_eq!(fs::read_to_string(&path).unwrap(), original);
}

/// (c) Save then load returns the token, read back from the store.
#[test]
fn save_then_load_round_trips_the_token_through_the_store() {
    let dir = TempDir::new().unwrap();
    let path = settings_file(&dir);
    let store = MemoryApiKeyStore::new();
    let saved = with_token(DUMMY);

    saved.save_with(&path, &store).expect("a save");
    let loaded = BackendSettings::load_with(&path, &store);
    let (reported, _) = BackendSettings::load_reporting_with(&path, &store);

    assert_eq!(loaded, saved);
    assert_eq!(reported, saved);
}

/// (d) A blank token deletes the stored secret.
#[test]
fn saving_a_blank_token_deletes_the_stored_secret() {
    let dir = TempDir::new().unwrap();
    let path = settings_file(&dir);
    let store = MemoryApiKeyStore::with_key(DUMMY);

    with_token("   ").save_with(&path, &store).expect("a save");

    assert_eq!(store.load().unwrap(), "");
    assert_eq!(BackendSettings::load_with(&path, &store).bearer_token, "");
}

/// (e) When the store cannot take the token, nothing is written: no plaintext fallback, and the
/// previous file stays as it was.
#[test]
fn a_failing_store_fails_the_save_and_writes_no_plaintext() {
    let dir = TempDir::new().unwrap();
    let path = settings_file(&dir);

    let error = with_token(DUMMY)
        .save_with(&path, &FailingStore)
        .expect_err("the save must fail");
    assert!(matches!(error, SettingsError::Secret(_)), "{error:?}");
    assert!(
        error.to_string().starts_with("failed to write"),
        "the UI classifies it as a save failure: {error}"
    );
    assert!(!path.exists(), "no settings file may be written");

    let store = MemoryApiKeyStore::new();
    BackendSettings::default().save_with(&path, &store).unwrap();
    let before = fs::read_to_string(&path).unwrap();
    with_token(DUMMY)
        .save_with(&path, &FailingStore)
        .unwrap_err();
    assert_eq!(fs::read_to_string(&path).unwrap(), before);
    assert!(!before.contains(DUMMY));
}

/// A store that cannot be read loads an empty token instead of failing the whole load.
#[test]
fn an_unreadable_store_loads_an_empty_token() {
    let dir = TempDir::new().unwrap();
    let path = settings_file(&dir);
    with_token(DUMMY)
        .save_with(&path, &MemoryApiKeyStore::new())
        .unwrap();

    let settings = BackendSettings::load_with(&path, &FailingStore);

    assert_eq!(settings.bearer_token, "");
    assert_eq!(settings.store_id, "store-1");
}

/// The bearer token has its own identity; the API key's coordinates are unchanged, so an
/// existing API key credential/file is still found (no API-key migration).
#[test]
fn the_bearer_identity_is_distinct_and_the_api_key_identity_is_unchanged() {
    use acc_core::secret::{API_KEY_SECRET, BEARER_TOKEN_SECRET};

    assert_eq!(
        API_KEY_SECRET.service,
        "AnimatronicsControlCenter.BackendApi"
    );
    assert_eq!(API_KEY_SECRET.account, "X-API-Key");
    assert_eq!(API_KEY_SECRET.file_name, "api-key.enc");
    assert_eq!(API_KEY_SECRET.magic, b"ACC-APIKEY\x01");
    assert_eq!(API_KEY_SECRET.hkdf_info, b"acc-core backend api key v1");
    // WinUI wrote the API key as a UTF-16 password; it must stay readable.
    const { assert!(!API_KEY_SECRET.windows_utf8) };

    assert_eq!(BEARER_TOKEN_SECRET.service, API_KEY_SECRET.service);
    assert_eq!(BEARER_TOKEN_SECRET.account, "BackendBearerToken");
    assert_ne!(BEARER_TOKEN_SECRET.file_name, API_KEY_SECRET.file_name);
    assert_ne!(BEARER_TOKEN_SECRET.magic, API_KEY_SECRET.magic);
    assert_ne!(BEARER_TOKEN_SECRET.hkdf_info, API_KEY_SECRET.hkdf_info);
}

// ── default store (Unix: encrypted file under the settings directory) ───

#[cfg(unix)]
mod default_store {
    use super::*;
    use acc_core::secret::{API_KEY_FILE, BEARER_TOKEN_FILE, SECRETS_DIR};

    #[test]
    fn save_keeps_the_token_out_of_the_json_and_in_its_own_encrypted_file() {
        let dir = TempDir::new().unwrap();
        let path = settings_file(&dir);

        with_token(DUMMY).save(&path).expect("a save");

        assert_no_plaintext(&path, DUMMY);
        let secrets = dir.path().join(SECRETS_DIR);
        let blob = fs::read(secrets.join(BEARER_TOKEN_FILE)).expect("the bearer file");
        assert!(!String::from_utf8_lossy(&blob).contains(DUMMY));
        assert!(
            !secrets.join(API_KEY_FILE).exists(),
            "the API key file must not be touched"
        );
        assert_eq!(BackendSettings::load(&path).bearer_token, DUMMY);
    }

    #[test]
    fn load_migrates_a_legacy_token() {
        let dir = TempDir::new().unwrap();
        let path = settings_file(&dir);
        write_legacy_file(&path, LEGACY);

        let (settings, recovery) = BackendSettings::load_reporting(&path);

        assert!(recovery.is_none());
        assert_eq!(settings.bearer_token, LEGACY);
        assert_no_plaintext(&path, LEGACY);
        assert_eq!(BackendSettings::load(&path).bearer_token, LEGACY);
    }

    #[test]
    fn api_key_and_bearer_token_live_side_by_side_without_clashing() {
        use acc_core::secret::{FileApiKeyStore, BEARER_TOKEN_SECRET};

        let dir = TempDir::new().unwrap();
        let api = FileApiKeyStore::with_machine_binding(dir.path(), b"test-machine".to_vec());
        let bearer = api.clone().with_secret(BEARER_TOKEN_SECRET);

        api.save("dummy-api-key").unwrap();
        bearer.save(DUMMY).unwrap();
        assert_eq!(api.load().unwrap(), "dummy-api-key");
        assert_eq!(bearer.load().unwrap(), DUMMY);

        bearer.save("").unwrap();
        assert_eq!(
            api.load().unwrap(),
            "dummy-api-key",
            "deleting one keeps the other"
        );
        assert_eq!(bearer.load().unwrap(), "");
    }

    /// A bearer file put where the API key file belongs does not decrypt as an API key (own header
    /// and HKDF info), so one secret can never be read back as the other.
    #[test]
    fn a_bearer_file_does_not_decrypt_as_the_api_key() {
        use acc_core::secret::{FileApiKeyStore, BEARER_TOKEN_SECRET};

        let dir = TempDir::new().unwrap();
        let api = FileApiKeyStore::with_machine_binding(dir.path(), b"test-machine".to_vec());
        api.clone()
            .with_secret(BEARER_TOKEN_SECRET)
            .save(DUMMY)
            .unwrap();
        let secrets = dir.path().join(SECRETS_DIR);
        fs::rename(secrets.join(BEARER_TOKEN_FILE), secrets.join(API_KEY_FILE)).unwrap();

        assert!(matches!(api.load(), Err(ApiKeyError::Crypto(_))));
    }

    #[test]
    fn a_blank_save_deletes_the_encrypted_file() {
        let dir = TempDir::new().unwrap();
        let path = settings_file(&dir);
        with_token(DUMMY).save(&path).unwrap();

        with_token("").save(&path).unwrap();

        let bearer = dir.path().join(SECRETS_DIR).join(BEARER_TOKEN_FILE);
        assert!(!bearer.exists());
        assert_eq!(BackendSettings::load(&path).bearer_token, "");
    }
}
