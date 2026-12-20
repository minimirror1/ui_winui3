//! The backend API key and bearer token, kept out of the settings JSON.
//!
//! Both secrets use the same machinery, each under its own [`SecretIdentity`]:
//! [`API_KEY_SECRET`] (unchanged since WinUI) and [`BEARER_TOKEN_SECRET`] (audit I7 — the token
//! used to sit in `backend-settings.json` in clear text; see `settings.rs` for the migration).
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
pub use file::{FileApiKeyStore, API_KEY_FILE, BEARER_TOKEN_FILE, INSTALL_KEY_FILE, SECRETS_DIR};

/// `BackendApiKeyStore.ResourceName` — must not change, or saved keys become unreachable.
pub const API_KEY_SERVICE: &str = "AnimatronicsControlCenter.BackendApi";

/// `BackendApiKeyStore.UserName`.
pub const API_KEY_ACCOUNT: &str = "X-API-Key";

/// Where one secret lives: its Credential Manager coordinates on Windows, its encrypted file
/// (name, header, HKDF info) under `<data_dir>/.secrets` elsewhere. Distinct identities never share
/// a credential or a file, and a file of one identity does not decrypt as another.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SecretIdentity {
    /// Windows credential service.
    pub service: &'static str,
    /// Windows credential account (target name is `{account}.{service}`).
    pub account: &'static str,
    /// File name under `<data_dir>/.secrets` (Unix).
    pub file_name: &'static str,
    /// File header and AEAD associated data (Unix).
    pub magic: &'static [u8],
    /// HKDF `info`, so each secret is encrypted under its own derived key (Unix).
    pub hkdf_info: &'static [u8],
    /// Windows: store the UTF-8 bytes instead of the UTF-16 password `keyring` writes by default.
    /// UTF-16 is what WinUI's `PasswordVault` wrote for the API key, so that one must keep it;
    /// UTF-8 doubles the room a long bearer token (JWT) gets in the 2560-byte credential blob.
    pub windows_utf8: bool,
}

/// The API key — storage location and format unchanged (no migration).
pub const API_KEY_SECRET: SecretIdentity = SecretIdentity {
    service: API_KEY_SERVICE,
    account: API_KEY_ACCOUNT,
    file_name: "api-key.enc",
    magic: b"ACC-APIKEY\x01",
    hkdf_info: b"acc-core backend api key v1",
    windows_utf8: false,
};

/// The backend bearer token (`BackendBearerToken`).
pub const BEARER_TOKEN_SECRET: SecretIdentity = SecretIdentity {
    service: API_KEY_SERVICE,
    account: "BackendBearerToken",
    file_name: "bearer-token.enc",
    magic: b"ACC-BEARER\x01",
    hkdf_info: b"acc-core backend bearer token v1",
    windows_utf8: true,
};

/// The store Wi-Fi password behind the Wi-Fi QR (설정 › 바탕화면), with the network it is for.
pub const WIFI_PASSWORD_SECRET: SecretIdentity = SecretIdentity {
    service: API_KEY_SERVICE,
    account: "WallpaperWifi",
    file_name: "wallpaper-wifi.enc",
    magic: b"ACC-WIFIPW\x01",
    hkdf_info: b"acc-core wallpaper wifi v1",
    windows_utf8: true,
};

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
/// under the app data directory on other Unix platforms. Holds the API key unless built with
/// [`KeyringApiKeyStore::for_secret`].
#[derive(Debug, Clone)]
pub struct KeyringApiKeyStore {
    /// `None` only from [`KeyringApiKeyStore::new`] off Windows, which then has nowhere to persist.
    #[cfg(unix)]
    file: Option<FileApiKeyStore>,
    #[cfg(not(unix))]
    secret: SecretIdentity,
}

impl Default for KeyringApiKeyStore {
    fn default() -> Self {
        Self::new()
    }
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
            #[cfg(not(unix))]
            secret: API_KEY_SECRET,
        }
    }

    /// The platform store for an app whose data directory (the one holding
    /// `backend-settings.json`) is `data_dir`. Windows ignores the directory: the key stays in
    /// the Credential Manager exactly as before.
    pub fn with_data_dir(data_dir: impl Into<PathBuf>) -> Self {
        Self::for_secret(API_KEY_SECRET, data_dir)
    }

    /// [`KeyringApiKeyStore::with_data_dir`] for any secret, e.g. [`BEARER_TOKEN_SECRET`].
    pub fn for_secret(secret: SecretIdentity, data_dir: impl Into<PathBuf>) -> Self {
        #[cfg(unix)]
        {
            Self {
                file: Some(FileApiKeyStore::new(data_dir).with_secret(secret)),
            }
        }
        #[cfg(not(unix))]
        {
            let _: PathBuf = data_dir.into();
            Self { secret }
        }
    }

    #[cfg(unix)]
    fn file(&self) -> Result<&FileApiKeyStore, ApiKeyError> {
        self.file.as_ref().ok_or(ApiKeyError::Unavailable)
    }

    #[cfg(not(unix))]
    fn entry(&self) -> Result<keyring::Entry, ApiKeyError> {
        Ok(keyring::Entry::new(
            self.secret.service,
            self.secret.account,
        )?)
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
        let entry = self.entry()?;
        let loaded = if self.secret.windows_utf8 {
            // The bytes are dropped, not carried in the error, so its Debug never shows them.
            entry.get_secret().and_then(|bytes| {
                String::from_utf8(bytes).map_err(|_| keyring::Error::BadEncoding(Vec::new()))
            })
        } else {
            entry.get_password()
        };
        match loaded {
            Ok(password) => Ok(password),
            // `RetrieveAll()` + filter in C#; "no such credential" is not an error there either.
            Err(keyring::Error::NoEntry) => Ok(String::new()),
            Err(error) => Err(error.into()),
        }
    }

    fn save(&self, api_key: &str) -> Result<(), ApiKeyError> {
        let entry = self.entry()?;
        let normalized = api_key.trim();

        if normalized.is_empty() {
            // C# removes the existing credential and adds nothing back.
            return match entry.delete_credential() {
                Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
                Err(error) => Err(error.into()),
            };
        }

        if self.secret.windows_utf8 {
            entry.set_secret(normalized.as_bytes())?;
        } else {
            entry.set_password(normalized)?;
        }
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
