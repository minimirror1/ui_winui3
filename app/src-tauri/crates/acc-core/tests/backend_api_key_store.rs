//! Behaviour `legacy-winui/.../Infrastructure/BackendApiKeyStore.cs` has but MSTest never covered
//! directly — `BackendSettingsSourceTests` only greps the C# source for `RetrieveAll()`.
//!
//! Everything here runs against [`MemoryApiKeyStore`], never a real credential store: no test in
//! this crate reads or writes an OS secret. `KeyringApiKeyStore`'s Windows path is covered only by
//! the manual check listed in README.md, because no test off Windows can prove anything about the
//! Credential Manager. The Unix file store has its own temp-dir tests in `file_api_key_store.rs`.

use acc_core::secret::{ApiKeyStore, MemoryApiKeyStore, API_KEY_ACCOUNT, API_KEY_SERVICE};

/// The service / account pair is how an *already installed* WinUI app's key is found again.
/// Changing either string silently orphans every saved credential.
#[test]
fn the_credential_coordinates_match_the_winui_password_vault_entry() {
    assert_eq!(API_KEY_SERVICE, "AnimatronicsControlCenter.BackendApi");
    assert_eq!(API_KEY_ACCOUNT, "X-API-Key");
}

/// `Load` returns `string.Empty` when no credential matches, rather than throwing.
#[test]
fn a_missing_credential_loads_as_an_empty_string() {
    let store = MemoryApiKeyStore::new();

    assert_eq!(store.load().expect("a read"), "");
}

#[test]
fn save_then_load_round_trips_the_key() {
    let store = MemoryApiKeyStore::new();

    store.save("not-a-real-key").expect("a write");

    assert_eq!(store.load().expect("a read"), "not-a-real-key");
}

/// `apiKey.Trim()` — the settings screen's text box keeps whatever the operator pasted, and a
/// trailing newline in an `X-API-Key` header would make every request fail.
#[test]
fn save_trims_surrounding_whitespace() {
    let store = MemoryApiKeyStore::new();

    store.save("  not-a-real-key\n").expect("a write");

    assert_eq!(store.load().expect("a read"), "not-a-real-key");
}

/// A blank key removes the credential instead of storing an empty one, so "no key configured"
/// has one representation rather than two.
#[test]
fn saving_a_blank_key_clears_the_stored_one() {
    let store = MemoryApiKeyStore::with_key("not-a-real-key");

    store.save("   ").expect("a write");

    assert_eq!(store.load().expect("a read"), "");
}

/// A later save replaces the earlier key; C# removes the credential before adding the new one.
#[test]
fn saving_twice_keeps_only_the_second_key() {
    let store = MemoryApiKeyStore::new();

    store.save("first").expect("a write");
    store.save("second").expect("a write");

    assert_eq!(store.load().expect("a read"), "second");
}

/// The trait is what `SettingsService` takes in C#; a borrowed store has to satisfy it too, so a
/// caller can keep one store and hand it to several components.
#[test]
fn a_borrowed_store_is_still_an_api_key_store() {
    fn save_through(store: impl ApiKeyStore, key: &str) {
        store.save(key).expect("a write");
    }

    let store = MemoryApiKeyStore::new();
    save_through(&store, "not-a-real-key");

    assert_eq!(store.load().expect("a read"), "not-a-real-key");
}
