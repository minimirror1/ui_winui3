//! The backend API key, kept out of the settings JSON.
//!
//! Port of `legacy-winui/.../Infrastructure/BackendApiKeyStore.cs`. WinUI uses the WinRT
//! `PasswordVault`, which writes into the Windows Credential Manager; `keyring` with the
//! `windows-native` feature writes into the same store under the same service / account pair,
//! so an existing credential should be readable without migration. That is the one Phase 8
//! claim this crate cannot prove on Linux CI — see README.md.
//!
//! `BackendApiKeyStore` swallows every failure. Here both operations return a `Result` so the
//! shell can tell the operator that a key did not persist (`migration-status.md` §4 lists the
//! missing notification as a deliberate behaviour change).

use std::sync::Mutex;

/// `BackendApiKeyStore.ResourceName` — must not change, or saved keys become unreachable.
pub const API_KEY_SERVICE: &str = "AnimatronicsControlCenter.BackendApi";

/// `BackendApiKeyStore.UserName`.
pub const API_KEY_ACCOUNT: &str = "X-API-Key";

/// What went wrong talking to the credential store.
#[derive(Debug, thiserror::Error)]
pub enum ApiKeyError {
    /// The platform credential store refused the read or the write.
    #[error("credential store error for {API_KEY_SERVICE}/{API_KEY_ACCOUNT}: {0}")]
    Store(#[from] keyring::Error),
}

/// `IBackendApiKeyStore`.
pub trait ApiKeyStore {
    /// The stored key, or `""` when there is none — the C# `Load` contract.
    fn load(&self) -> Result<String, ApiKeyError>;

    /// Stores `api_key` trimmed. A blank key *deletes* the credential, as in C#.
    fn save(&self, api_key: &str) -> Result<(), ApiKeyError>;
}

/// The real store: Windows Credential Manager via `keyring`.
///
/// Without a credential-store feature `keyring` falls back to its in-process mock store, which
/// is what Linux builds of this crate get. Don't read a successful `save` here as proof that
/// the OS kept anything.
#[derive(Debug, Clone, Copy, Default)]
pub struct KeyringApiKeyStore;

impl KeyringApiKeyStore {
    /// Creates the store. Nothing is opened until the first call.
    pub const fn new() -> Self {
        Self
    }

    fn entry() -> Result<keyring::Entry, ApiKeyError> {
        Ok(keyring::Entry::new(API_KEY_SERVICE, API_KEY_ACCOUNT)?)
    }
}

impl ApiKeyStore for KeyringApiKeyStore {
    fn load(&self) -> Result<String, ApiKeyError> {
        match Self::entry()?.get_password() {
            Ok(password) => Ok(password),
            // `RetrieveAll()` + filter in C#; "no such credential" is not an error there either.
            Err(keyring::Error::NoEntry) => Ok(String::new()),
            Err(error) => Err(error.into()),
        }
    }

    fn save(&self, api_key: &str) -> Result<(), ApiKeyError> {
        let entry = Self::entry()?;
        let normalized = api_key.trim();

        if normalized.is_empty() {
            // C# removes the existing credential and adds nothing back.
            return match entry.delete_credential() {
                Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
                Err(error) => Err(error.into()),
            };
        }

        entry.set_password(normalized)?;
        Ok(())
    }
}

/// An in-process store for tests, so no test ever touches a real credential store.
///
/// Mirrors the `#else` branch of `BackendApiKeyStore` (the non-Windows build) and the
/// `FakeBackendApiKeyStore` the MSTest suite injects.
#[derive(Debug, Default)]
pub struct MemoryApiKeyStore {
    api_key: Mutex<String>,
}

impl MemoryApiKeyStore {
    /// An empty store.
    pub fn new() -> Self {
        Self::default()
    }

    /// Pre-seeded with `api_key`, for "the key was already saved" tests.
    pub fn with_key(api_key: impl Into<String>) -> Self {
        Self {
            api_key: Mutex::new(api_key.into()),
        }
    }
}

impl ApiKeyStore for MemoryApiKeyStore {
    fn load(&self) -> Result<String, ApiKeyError> {
        Ok(self.api_key.lock().expect("poisoned").clone())
    }

    fn save(&self, api_key: &str) -> Result<(), ApiKeyError> {
        *self.api_key.lock().expect("poisoned") = api_key.trim().to_owned();
        Ok(())
    }
}

impl<T: ApiKeyStore + ?Sized> ApiKeyStore for &T {
    fn load(&self) -> Result<String, ApiKeyError> {
        (**self).load()
    }

    fn save(&self, api_key: &str) -> Result<(), ApiKeyError> {
        (**self).save(api_key)
    }
}
