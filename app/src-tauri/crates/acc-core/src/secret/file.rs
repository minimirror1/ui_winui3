//! The non-Windows secret store: an encrypted, owner-only file under the app data directory.
//! One file per [`SecretIdentity`] — the API key and the bearer token share `install.key` but
//! have their own file name, header and HKDF info.
//!
//! Layout (`<data_dir>` is the directory that holds `backend-settings.json`):
//!
//! ```text
//! <data_dir>/.secrets/          0700
//! <data_dir>/.secrets/install.key   0600  32 random bytes, generated on first save
//! <data_dir>/.secrets/api-key.enc   0600  MAGIC ‖ 24-byte nonce ‖ XChaCha20-Poly1305(key)
//! <data_dir>/.secrets/bearer-token.enc  0600  same layout, its own MAGIC
//! ```
//!
//! The cipher key is `HKDF-SHA256(ikm = install.key, salt = machine-id, info = per secret)`, where machine-id is
//! `/etc/machine-id` (or `/var/lib/dbus/machine-id`, or empty when neither exists). Every write
//! uses a fresh random nonce and goes to a `0600` temp file in the same directory that is
//! fsynced and renamed over the target, so the file is never world-readable, not even briefly.
//!
//! # What this protects against — honestly
//!
//! On a headless Linux box there is no OS secret store to lean on, so the real protection is the
//! **file permissions**: only the same OS user (and root) can read `.secrets/`. The encryption
//! adds at-rest obfuscation: the key does not show up in plain text in a casual `grep`, a backup
//! or a copied data directory, and because the machine-id is mixed in, a `.secrets/` directory
//! copied to another machine does not decrypt there. It does **not** protect the key from code
//! running as the same user, which can read `install.key` and the machine-id just as this module
//! does.
//!
//! # Failure behaviour
//!
//! * Nothing saved (no directory, no file) → `load` returns `""`.
//! * A corrupted, truncated or foreign `api-key.enc` (or a lost/garbled `install.key`) → `load`
//!   returns [`ApiKeyError::Crypto`] with a fixed message — never file contents. `save` does not
//!   read the old file, so re-entering the key overwrites the bad one and recovers; a malformed
//!   `install.key` is replaced by a fresh one on save.

use std::fmt;
use std::fs::{self, DirBuilder, File, OpenOptions, Permissions};
use std::io::{self, Read, Write};
use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt, PermissionsExt};
use std::path::{Path, PathBuf};

use chacha20poly1305::aead::{Aead, KeyInit, Payload};
use chacha20poly1305::{XChaCha20Poly1305, XNonce};
use hkdf::Hkdf;
use sha2::Sha256;
use zeroize::{Zeroize, Zeroizing};

use super::{ApiKeyError, ApiKeyStore, SecretIdentity, API_KEY_SECRET, BEARER_TOKEN_SECRET};

/// Directory (inside the data directory) holding the key material. `acc-update`'s snapshot
/// excludes it by this name.
pub const SECRETS_DIR: &str = ".secrets";

/// The encrypted API key.
pub const API_KEY_FILE: &str = API_KEY_SECRET.file_name;

/// The encrypted backend bearer token.
pub const BEARER_TOKEN_FILE: &str = BEARER_TOKEN_SECRET.file_name;

/// The per-install random key.
pub const INSTALL_KEY_FILE: &str = "install.key";

// The file header (`SecretIdentity::magic`, format name + version) is also the AEAD associated
// data, so a header edit fails authentication.
const NONCE_LEN: usize = 24;
const KEY_LEN: usize = 32;
const MACHINE_ID_FILES: &[&str] = &["/etc/machine-id", "/var/lib/dbus/machine-id"];

/// The fixed message for every undecryptable state; it must not vary with the file's contents.
const UNREADABLE: &str =
    "the stored API key could not be decrypted (corrupted, or copied from another machine); save the key again";

/// Encrypted owner-only file store. See the module doc for the format and threat model.
#[derive(Clone)]
pub struct FileApiKeyStore {
    data_dir: PathBuf,
    machine_id: Vec<u8>,
    secret: SecretIdentity,
}

impl fmt::Debug for FileApiKeyStore {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("FileApiKeyStore")
            .field("data_dir", &self.data_dir)
            .field("file", &self.secret.file_name)
            .finish_non_exhaustive()
    }
}

impl FileApiKeyStore {
    /// The API key store under `data_dir`, bound to this machine's machine-id. Nothing is touched
    /// on disk until the first call.
    pub fn new(data_dir: impl Into<PathBuf>) -> Self {
        Self::with_machine_binding(data_dir, system_machine_id())
    }

    /// A store with an explicit machine binding instead of `/etc/machine-id` — for tests, which
    /// must be deterministic and prove that a different binding fails to decrypt.
    pub fn with_machine_binding(
        data_dir: impl Into<PathBuf>,
        machine_id: impl Into<Vec<u8>>,
    ) -> Self {
        Self {
            data_dir: data_dir.into(),
            machine_id: machine_id.into(),
            secret: API_KEY_SECRET,
        }
    }

    /// The same store for another secret (e.g. [`BEARER_TOKEN_SECRET`]).
    pub fn with_secret(mut self, secret: SecretIdentity) -> Self {
        self.secret = secret;
        self
    }

    /// `<data_dir>/.secrets`.
    pub fn secrets_dir(&self) -> PathBuf {
        self.data_dir.join(SECRETS_DIR)
    }

    fn api_key_path(&self) -> PathBuf {
        self.secrets_dir().join(self.secret.file_name)
    }

    fn install_key_path(&self) -> PathBuf {
        self.secrets_dir().join(INSTALL_KEY_FILE)
    }

    fn cipher(&self, install_key: &[u8; KEY_LEN]) -> XChaCha20Poly1305 {
        let mut okm = Zeroizing::new([0u8; KEY_LEN]);
        Hkdf::<Sha256>::new(Some(&self.machine_id), install_key)
            .expand(self.secret.hkdf_info, okm.as_mut())
            .expect("32 bytes is a valid HKDF-SHA256 output length");
        XChaCha20Poly1305::new(okm.as_ref().into())
    }

    /// Creates `.secrets` as 0700, or tightens an existing one. Refuses a symlink.
    fn ensure_secrets_dir(&self) -> Result<PathBuf, ApiKeyError> {
        let dir = self.secrets_dir();
        fs::create_dir_all(&self.data_dir).map_err(io_err("create the data directory"))?;
        match DirBuilder::new().mode(0o700).create(&dir) {
            Ok(()) => {}
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {}
            Err(error) => return Err(io_err("create the secrets directory")(error)),
        }
        check_dir(&dir)?;
        Ok(dir)
    }

    /// The install key, or `None` when the file is absent. A wrong-length file is a crypto error.
    fn read_install_key(&self) -> Result<Option<Zeroizing<[u8; KEY_LEN]>>, ApiKeyError> {
        let path = self.install_key_path();
        let Some(bytes) = read_owner_only(&path, "read the install key")? else {
            return Ok(None);
        };
        if bytes.len() != KEY_LEN {
            return Err(ApiKeyError::Crypto(UNREADABLE));
        }
        let mut key = Zeroizing::new([0u8; KEY_LEN]);
        key.copy_from_slice(&bytes);
        Ok(Some(key))
    }

    /// The install key, generating one when absent or malformed (the save path).
    fn install_key_for_save(&self, dir: &Path) -> Result<Zeroizing<[u8; KEY_LEN]>, ApiKeyError> {
        match self.read_install_key() {
            Ok(Some(key)) => return Ok(key),
            Ok(None) | Err(ApiKeyError::Crypto(_)) => {}
            Err(error) => return Err(error),
        }
        let mut key = Zeroizing::new([0u8; KEY_LEN]);
        getrandom::fill(key.as_mut()).map_err(|_| ApiKeyError::Crypto("no OS randomness"))?;
        write_atomic(dir, INSTALL_KEY_FILE, key.as_ref())?;
        Ok(key)
    }
}

impl ApiKeyStore for FileApiKeyStore {
    fn load(&self) -> Result<String, ApiKeyError> {
        let dir = self.secrets_dir();
        match fs::symlink_metadata(&dir) {
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(String::new()),
            Err(error) => return Err(io_err("inspect the secrets directory")(error)),
            Ok(_) => check_dir(&dir)?,
        }
        let Some(blob) = read_owner_only(&self.api_key_path(), "read the API key file")? else {
            return Ok(String::new());
        };
        let install_key = self
            .read_install_key()?
            .ok_or(ApiKeyError::Crypto(UNREADABLE))?;

        let magic = self.secret.magic;
        if blob.len() < magic.len() + NONCE_LEN || !blob.starts_with(magic) {
            return Err(ApiKeyError::Crypto(UNREADABLE));
        }
        let (nonce, ciphertext) = blob[magic.len()..].split_at(NONCE_LEN);
        let plaintext = self
            .cipher(&install_key)
            .decrypt(
                XNonce::from_slice(nonce),
                Payload {
                    msg: ciphertext,
                    aad: magic,
                },
            )
            .map_err(|_| ApiKeyError::Crypto(UNREADABLE))?;
        String::from_utf8(plaintext).map_err(|error| {
            error.into_bytes().zeroize();
            ApiKeyError::Crypto(UNREADABLE)
        })
    }

    fn save(&self, api_key: &str) -> Result<(), ApiKeyError> {
        let normalized = api_key.trim();

        if normalized.is_empty() {
            return match fs::remove_file(self.api_key_path()) {
                Ok(()) => Ok(()),
                Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
                Err(error) => Err(io_err("delete the API key file")(error)),
            };
        }

        let magic = self.secret.magic;
        let dir = self.ensure_secrets_dir()?;
        let install_key = self.install_key_for_save(&dir)?;

        let mut nonce = [0u8; NONCE_LEN];
        getrandom::fill(&mut nonce).map_err(|_| ApiKeyError::Crypto("no OS randomness"))?;
        let ciphertext = self
            .cipher(&install_key)
            .encrypt(
                XNonce::from_slice(&nonce),
                Payload {
                    msg: normalized.as_bytes(),
                    aad: magic,
                },
            )
            .map_err(|_| ApiKeyError::Crypto("the API key could not be encrypted"))?;

        let mut blob = Vec::with_capacity(magic.len() + NONCE_LEN + ciphertext.len());
        blob.extend_from_slice(magic);
        blob.extend_from_slice(&nonce);
        blob.extend_from_slice(&ciphertext);
        write_atomic(&dir, self.secret.file_name, &blob)
    }
}

fn io_err(context: &'static str) -> impl FnOnce(io::Error) -> ApiKeyError {
    move |source| ApiKeyError::Io { context, source }
}

/// `dir` must be a real directory (not a symlink); its mode is forced to 0700.
fn check_dir(dir: &Path) -> Result<(), ApiKeyError> {
    let meta = fs::symlink_metadata(dir).map_err(io_err("inspect the secrets directory"))?;
    if !meta.file_type().is_dir() {
        return Err(ApiKeyError::Io {
            context: "inspect the secrets directory",
            source: io::Error::other("not a directory (symlinks are refused)"),
        });
    }
    if meta.permissions().mode() & 0o777 != 0o700 {
        fs::set_permissions(dir, Permissions::from_mode(0o700))
            .map_err(io_err("restrict the secrets directory"))?;
    }
    Ok(())
}

/// Reads a regular file (not a symlink), forcing its mode to 0600 first. `None` when absent.
fn read_owner_only(
    path: &Path,
    context: &'static str,
) -> Result<Option<Zeroizing<Vec<u8>>>, ApiKeyError> {
    let meta = match fs::symlink_metadata(path) {
        Ok(meta) => meta,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(io_err(context)(error)),
    };
    if !meta.file_type().is_file() {
        return Err(ApiKeyError::Io {
            context,
            source: io::Error::other("not a regular file (symlinks are refused)"),
        });
    }
    if meta.permissions().mode() & 0o777 != 0o600 {
        fs::set_permissions(path, Permissions::from_mode(0o600)).map_err(io_err(context))?;
    }
    let mut bytes = Zeroizing::new(Vec::new());
    File::open(path)
        .and_then(|mut file| file.read_to_end(&mut bytes))
        .map_err(io_err(context))?;
    Ok(Some(bytes))
}

/// Temp file created 0600 in `dir` → write → fsync → rename over `name` → fsync `dir`.
fn write_atomic(dir: &Path, name: &str, bytes: &[u8]) -> Result<(), ApiKeyError> {
    let mut suffix = [0u8; 8];
    getrandom::fill(&mut suffix).map_err(|_| ApiKeyError::Crypto("no OS randomness"))?;
    let tmp = dir.join(format!(".{name}.{:016x}.tmp", u64::from_le_bytes(suffix)));

    let written = OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(&tmp)
        .and_then(|mut file| {
            file.write_all(bytes)?;
            file.sync_all()
        })
        .and_then(|()| fs::rename(&tmp, dir.join(name)));
    if let Err(error) = written {
        let _ = fs::remove_file(&tmp);
        return Err(io_err("write the secrets file")(error));
    }
    // Durability of the rename; a failure here does not undo the write, so it is not an error.
    if let Ok(handle) = File::open(dir) {
        let _ = handle.sync_all();
    }
    Ok(())
}

fn system_machine_id() -> Vec<u8> {
    MACHINE_ID_FILES
        .iter()
        .find_map(|path| fs::read_to_string(path).ok())
        .map(|id| id.trim().as_bytes().to_vec())
        .unwrap_or_default()
}
