//! The backend API key, kept out of the settings JSON.
//!
//! Port of `legacy-winui/.../Infrastructure/BackendApiKeyStore.cs`. WinUI uses the WinRT
//! `PasswordVault`, which writes into the Windows Credential Manager; `keyring` with the
//! `windows-native` feature writes into the same store under the same service / account pair,
//! so an existing credential should be readable without migration. That is the one Phase 8
//! claim this crate cannot prove on Linux CI — see README.md.
//!
//! Off Windows there is no Credential Manager, and `keyring` without a backend feature is an
//! in-process mock that forgets the key between calls. Unix builds therefore keep the key in
//! [`FileApiKeyStore`]: an encrypted, owner-only file under the app data directory (see
//! `secret/file.rs` for the format and an honest threat model). The Secret Service (GNOME
//! keyring / KWallet) is deliberately not used: it is absent on the headless boxes this build
//! runs on, `keyring`'s pure-Rust backend would pull a second `zbus` major, and a locked
//! collection can raise an unlock prompt that blocks the calling command.
//!
//! `BackendApiKeyStore` swallows every failure. Here both operations return a `Result` so the
//! shell can tell the operator that a key did not persist (`migration-status.md` §4 lists the
//! missing notification as a deliberate behaviour change).

use std::path::PathBuf;
use std::sync::Mutex;

#[cfg(unix)]
mod file;
#[cfg(unix)]
pub use file::{FileApiKeyStore, API_KEY_FILE, INSTALL_KEY_FILE, SECRETS_DIR};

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
    /// The file store could not read, write or secure a file. `context` is a fixed phrase and
    /// `source` an OS error — neither ever carries the key or file contents.
    #[error("API key file store: could not {context}: {source}")]
    Io {
        context: &'static str,
        #[source]
        source: std::io::Error,
    },
    /// The file store's encryption failed, or a stored file does not decrypt. Fixed messages only.
    #[error("API key file store: {0}")]
    Crypto(&'static str),
    /// No persistent store exists on this platform without a data directory
    /// ([`KeyringApiKeyStore::new`] off Windows).
    #[error("no persistent API key store is configured on this platform")]
    Unavailable,
}

/// `IBackendApiKeyStore`.
pub trait ApiKeyStore {
    /// The stored key, or `""` when there is none — the C# `Load` contract.
    fn load(&self) -> Result<String, ApiKeyError>;

    /// Stores `api_key` trimmed. A blank key *deletes* the credential, as in C#.
    fn save(&self, api_key: &str) -> Result<(), ApiKeyError>;
}

/// The real store: Windows Credential Manager via `keyring` on Windows, [`FileApiKeyStore`]
/// under the app data directory on other Unix platforms.
#[derive(Debug, Clone, Default)]
pub struct KeyringApiKeyStore {
    /// `None` only from [`KeyringApiKeyStore::new`] off Windows, which then has nowhere to persist.
    #[cfg(unix)]
    file: Option<FileApiKeyStore>,
}

impl KeyringApiKeyStore {
    /// Creates the store. Nothing is opened until the first call.
    ///
    /// On Windows this is the full store. Off Windows it has no data directory, so every call
    /// fails with [`ApiKeyError::Unavailable`] — use [`KeyringApiKeyStore::with_data_dir`].
    pub const fn new() -> Self {
        Self {
            #[cfg(unix)]
            file: None,
        }
    }

    /// The platform store for an app whose data directory (the one holding
    /// `backend-settings.json`) is `data_dir`. Windows ignores the directory: the key stays in
    /// the Credential Manager exactly as before.
    pub fn with_data_dir(data_dir: impl Into<PathBuf>) -> Self {
        #[cfg(unix)]
        {
            Self {
                file: Some(FileApiKeyStore::new(data_dir)),
            }
        }
        #[cfg(not(unix))]
        {
            let _: PathBuf = data_dir.into();
            Self::new()
        }
    }

    #[cfg(unix)]
    fn file(&self) -> Result<&FileApiKeyStore, ApiKeyError> {
        self.file.as_ref().ok_or(ApiKeyError::Unavailable)
    }

    #[cfg(not(unix))]
    fn entry() -> Result<keyring::Entry, ApiKeyError> {
        Ok(keyring::Entry::new(API_KEY_SERVICE, API_KEY_ACCOUNT)?)
    }
}

#[cfg(unix)]
impl ApiKeyStore for KeyringApiKeyStore {
    fn load(&self) -> Result<String, ApiKeyError> {
        self.file()?.load()
    }

    fn save(&self, api_key: &str) -> Result<(), ApiKeyError> {
        self.file()?.save(api_key)
    }
}

#[cfg(not(unix))]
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
