//! Minisign verification for the two things this crate trusts: the manifest (detached
//! `latest.json.minisig`) and the artifacts it points at (Tauri's `signature` field).
//!
//! Both check against a *set* of trusted keys, so the operational key and the offline break-glass
//! key can both be compiled in. A signature made by a key outside the set is [`UnknownKey`]; a
//! signature that names a trusted key but does not match the bytes is [`Invalid`] — the two are
//! kept apart because the first is a rotation problem and the second is tampering or corruption.
//!
//! Legacy (non-prehashed) minisign signatures are accepted, exactly as `tauri-plugin-updater`
//! 2.13.1 accepts them (`verify(.., allow_legacy = true)`): this crate must never be stricter than
//! the plugin about an artifact the plugin would install.
//!
//! [`UnknownKey`]: SignatureError::UnknownKey
//! [`Invalid`]: SignatureError::Invalid

use std::fmt;

use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use chrono::{DateTime, Utc};
use minisign_verify::{PublicKey, Signature};
use semver::Version;

use crate::manifest::{Manifest, ManifestError};

const UNTRUSTED_COMMENT_PREFIX: &str = "untrusted comment:";

/// The 8-byte key id minisign stamps into public keys and signatures.
#[derive(Clone, Copy, PartialEq, Eq, Hash)]
pub struct KeyId([u8; 8]);

impl KeyId {
    /// A minisign public key (42 bytes) or signature (74 bytes) starts `alg(2) | key_id(8)`.
    fn from_decoded(bin: &[u8]) -> Option<Self> {
        Some(Self(bin.get(2..10)?.try_into().ok()?))
    }
}

/// Uppercase hex of the id's bytes in reverse, which is how `minisign -G` prints it
/// (`untrusted comment: minisign public key E7620F1842B4E81F`).
impl fmt::Display for KeyId {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        self.0.iter().rev().try_for_each(|b| write!(f, "{b:02X}"))
    }
}

impl fmt::Debug for KeyId {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "KeyId({self})")
    }
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum KeyError {
    #[error("no trusted public keys configured")]
    Empty,
    #[error("trusted key #{index} is not a minisign public key: {reason}")]
    Malformed { index: usize, reason: String },
}

/// Public keys any one of which may vouch for a signature.
#[derive(Debug, Clone)]
pub struct TrustedKeys {
    keys: Vec<(KeyId, PublicKey)>,
}

impl TrustedKeys {
    /// Builds the set from encoded keys. Each entry may be any of:
    /// * the `pubkey` value from `tauri.conf.json` (base64 of the `.pub` file text),
    /// * the `.pub` file text itself (`untrusted comment: ...` + key line),
    /// * the bare key line (`RWQ...`).
    pub fn parse<S: AsRef<str>>(encoded: &[S]) -> Result<Self, KeyError> {
        if encoded.is_empty() {
            return Err(KeyError::Empty);
        }
        let keys = encoded
            .iter()
            .enumerate()
            .map(|(index, raw)| {
                parse_public_key(raw.as_ref())
                    .map_err(|reason| KeyError::Malformed { index, reason })
            })
            .collect::<Result<Vec<_>, _>>()?;
        Ok(Self { keys })
    }

    pub fn key_ids(&self) -> impl Iterator<Item = KeyId> + '_ {
        self.keys.iter().map(|(id, _)| *id)
    }

    fn find(&self, id: KeyId) -> Option<&PublicKey> {
        self.keys.iter().find(|(k, _)| *k == id).map(|(_, key)| key)
    }
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum SignatureError {
    #[error("no detached signature was supplied (latest.json.minisig)")]
    Unsigned,
    #[error("signature is malformed: {0}")]
    Malformed(String),
    #[error("signed by key {key_id}, which is not in the trusted set")]
    UnknownKey { key_id: KeyId },
    #[error("signature from trusted key {key_id} does not match the data")]
    Invalid { key_id: KeyId },
    #[error("artifact was signed for version {signed} but {announced} was announced")]
    SignedVersionMismatch { signed: String, announced: String },
    #[error("artifact signature carries no `version:` in its trusted comment")]
    MissingSignedVersion,
}

/// Verifies `data` against a detached `.minisig`. `None` (or blank) is [`SignatureError::Unsigned`],
/// so a caller that failed to download the signature cannot fall through to "verified".
///
/// The signature may be the minisign file text or, as `tauri signer sign` writes its `.sig`, the
/// base64 of that text.
pub fn verify_manifest(
    data: &[u8],
    minisig: Option<&[u8]>,
    keys: &TrustedKeys,
) -> Result<KeyId, SignatureError> {
    let bytes = minisig
        .filter(|b| !b.iter().all(u8::is_ascii_whitespace))
        .ok_or(SignatureError::Unsigned)?;
    let text = std::str::from_utf8(bytes)
        .map_err(|_| SignatureError::Malformed("signature file is not UTF-8".into()))?;
    let decoded = decode_tauri_text(text);
    verify_text(data, decoded.as_deref().unwrap_or(text), keys).map(|(key_id, _)| key_id)
}

/// A manifest whose bytes were verified before they were parsed.
#[derive(Debug, Clone, PartialEq)]
pub struct SignedManifest {
    pub manifest: Manifest,
    pub key_id: KeyId,
}

#[derive(Debug, Clone, PartialEq, thiserror::Error)]
pub enum OpenError {
    #[error(transparent)]
    Signature(#[from] SignatureError),
    #[error(transparent)]
    Manifest(#[from] ManifestError),
}

/// Verify, then parse. The signature check runs first so nothing unsigned ever reaches the parser.
pub fn open_manifest(
    data: &[u8],
    minisig: Option<&[u8]>,
    keys: &TrustedKeys,
) -> Result<SignedManifest, OpenError> {
    let key_id = verify_manifest(data, minisig, keys)?;
    let manifest = Manifest::parse(data)?;
    Ok(SignedManifest { manifest, key_id })
}

/// What a successful [`verify_artifact`] proved.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VerifiedArtifact {
    pub key_id: KeyId,
    /// The `version:` field of the (signature-covered) trusted comment, if the signer wrote one.
    pub signed_version: Option<String>,
    pub trusted_comment: String,
}

/// Verifies an artifact's bytes against the `signature` field of a Tauri `latest.json` entry.
///
/// Tauri puts the **base64 of the `.sig` file text** in that field (confirmed against
/// `tauri-plugin-updater` 2.13.1 `verify_signature`: `base64_to_string(release_signature)` then
/// `Signature::decode`). The `pubkey` in `tauri.conf.json` is encoded the same way.
///
/// Newer Tauri CLIs record `version:<semver>` in the trusted comment. Like the plugin, a present
/// version must equal `announced` (it stops a tampered manifest pairing a new version number with an
/// older release's installer and signature); an absent one is an error only when
/// `require_signed_version` is set.
pub fn verify_artifact(
    data: &[u8],
    tauri_signature: &str,
    keys: &TrustedKeys,
    announced: &Version,
    require_signed_version: bool,
) -> Result<VerifiedArtifact, SignatureError> {
    let text = decode_tauri_text(tauri_signature)
        .ok_or_else(|| SignatureError::Malformed("not base64 of a minisign .sig file".into()))?;
    let (key_id, signature) = verify_text(data, &text, keys)?;
    let trusted_comment = signature.trusted_comment().to_owned();
    let signed_version = signed_version(&trusted_comment).map(str::to_owned);

    match &signed_version {
        Some(signed) => {
            let matches = match Version::parse(signed.trim_start_matches('v')) {
                Ok(parsed) => parsed == *announced,
                Err(_) => signed == &announced.to_string(),
            };
            if !matches {
                return Err(SignatureError::SignedVersionMismatch {
                    signed: signed.clone(),
                    announced: announced.to_string(),
                });
            }
        }
        None if require_signed_version => return Err(SignatureError::MissingSignedVersion),
        None => {}
    }

    Ok(VerifiedArtifact {
        key_id,
        signed_version,
        trusted_comment,
    })
}

/// Anti-replay: the manifest is older than one this install already accepted.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
#[error("stale manifest: pub_date {pub_date} is older than the last accepted {last_accepted}")]
pub struct StaleManifest {
    pub pub_date: DateTime<Utc>,
    pub last_accepted: DateTime<Utc>,
}

/// Rejects a `pub_date` strictly older than `last_accepted`. Equal passes, so re-fetching the
/// manifest already accepted is not an error; `None` (nothing accepted yet) always passes.
pub fn check_not_stale(
    pub_date: DateTime<Utc>,
    last_accepted: Option<DateTime<Utc>>,
) -> Result<(), StaleManifest> {
    match last_accepted {
        Some(last_accepted) if pub_date < last_accepted => Err(StaleManifest {
            pub_date,
            last_accepted,
        }),
        _ => Ok(()),
    }
}

fn verify_text(
    data: &[u8],
    sig_text: &str,
    keys: &TrustedKeys,
) -> Result<(KeyId, Signature), SignatureError> {
    let signature =
        Signature::decode(sig_text).map_err(|e| SignatureError::Malformed(e.to_string()))?;
    let key_id = key_line(sig_text)
        .and_then(decode_key_id)
        .ok_or_else(|| SignatureError::Malformed("signature has no key id".into()))?;
    let key = keys
        .find(key_id)
        .ok_or(SignatureError::UnknownKey { key_id })?;
    key.verify(data, &signature, true).map_err(|e| match e {
        minisign_verify::Error::InvalidSignature => SignatureError::Invalid { key_id },
        other => SignatureError::Malformed(other.to_string()),
    })?;
    Ok((key_id, signature))
}

/// The second line of a minisign file: the base64 payload under the `untrusted comment:` line.
fn key_line(file_text: &str) -> Option<&str> {
    file_text.lines().nth(1).map(str::trim)
}

fn decode_key_id(base64_line: &str) -> Option<KeyId> {
    KeyId::from_decoded(&STANDARD.decode(base64_line).ok()?)
}

/// `base64(file text)` -> file text, when the result really is a minisign file.
fn decode_tauri_text(encoded: &str) -> Option<String> {
    let bytes = STANDARD.decode(encoded.trim()).ok()?;
    let text = String::from_utf8(bytes).ok()?;
    text.trim_start()
        .starts_with(UNTRUSTED_COMMENT_PREFIX)
        .then_some(text)
}

fn parse_public_key(raw: &str) -> Result<(KeyId, PublicKey), String> {
    let trimmed = raw.trim();
    let file_text = if trimmed.starts_with(UNTRUSTED_COMMENT_PREFIX) {
        Some(trimmed.to_owned())
    } else {
        decode_tauri_text(trimmed)
    };
    let line = match &file_text {
        Some(text) => key_line(text).ok_or("public key file has no key line")?,
        None => trimmed,
    };
    let key = PublicKey::from_base64(line).map_err(|e| e.to_string())?;
    let key_id = decode_key_id(line).ok_or("public key has no key id")?;
    Ok((key_id, key))
}

/// Tauri CLI trusted comments are tab-separated `key:value` pairs, e.g.
/// `timestamp:1700000000\tfile:app.tar.gz\tversion:1.2.3`.
fn signed_version(trusted_comment: &str) -> Option<&str> {
    trusted_comment
        .split('\t')
        .find_map(|field| field.strip_prefix("version:"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testkit::{manifest_json, TestKey};

    /// Public key, message and prehashed signature from `minisign-verify`'s own docs: a signature
    /// produced by real minisign, not by the test signer.
    const REAL_PUBKEY_LINE: &str = "RWQf6LRCGA9i53mlYecO4IzT51TGPpvWucNSCh1CBM0QTaLn73Y7GFO3";
    const REAL_SIG_TEXT: &str = "untrusted comment: signature from minisign secret key\n\
RUQf6LRCGA9i559r3g7V1qNyJDApGip8MfqcadIgT9CuhV3EMhHoN1mGTkUidF/z7SrlQgXdy8ofjb7bNJJylDOocrCo8KLzZwo=\n\
trusted comment: timestamp:1556193335\tfile:test\n\
y/rUw2y8/hOUYjZU71eHp/Wo1KZ40fGy2VJEDl34XMJM+TX48Ss/17u3IvIfbVR1FkZZSNCisQbuQY+bHwhEBg==\n";

    fn keys_of(keys: &[&TestKey]) -> TrustedKeys {
        let encoded: Vec<String> = keys.iter().map(|k| k.pubkey_tauri()).collect();
        TrustedKeys::parse(&encoded).unwrap()
    }

    fn id_of(key: &TestKey) -> KeyId {
        keys_of(&[key]).key_ids().next().unwrap()
    }

    #[test]
    fn valid_manifest_signature_reports_the_matching_key() {
        let key = TestKey::generate();
        let data = br#"{"version":"1.0.0"}"#;
        let sig = key.sign(data, "timestamp:1");

        let id = verify_manifest(data, Some(sig.as_bytes()), &keys_of(&[&key])).unwrap();
        assert_eq!(id.to_string(), key.key_id_display());
    }

    #[test]
    fn any_key_in_the_set_may_sign_and_the_matching_one_is_reported() {
        let primary = TestKey::generate();
        let break_glass = TestKey::generate();
        let keys = keys_of(&[&primary, &break_glass]);
        let data = b"payload";

        let by_primary = verify_manifest(data, Some(primary.sign(data, "t").as_bytes()), &keys);
        let by_glass = verify_manifest(data, Some(break_glass.sign(data, "t").as_bytes()), &keys);

        assert_eq!(by_primary.unwrap(), id_of(&primary));
        assert_eq!(by_glass.unwrap(), id_of(&break_glass));
        assert_ne!(id_of(&primary), id_of(&break_glass));
    }

    #[test]
    fn manifest_signature_may_be_tauris_base64_of_the_sig_file() {
        let key = TestKey::generate();
        let data = br#"{"version":"1.0.0"}"#;
        let field = key.tauri_signature(data, "timestamp:1\tfile:latest.json");

        let id = verify_manifest(data, Some(field.as_bytes()), &keys_of(&[&key])).unwrap();
        assert_eq!(id, id_of(&key));
        assert_eq!(
            verify_manifest(b"other", Some(field.as_bytes()), &keys_of(&[&key])),
            Err(SignatureError::Invalid { key_id: id })
        );
    }

    #[test]
    fn legacy_signatures_are_accepted_like_the_plugin_does() {
        let key = TestKey::generate();
        let sig = key.sign_legacy(b"data", "t");
        assert!(verify_manifest(b"data", Some(sig.as_bytes()), &keys_of(&[&key])).is_ok());
    }

    #[test]
    fn real_minisign_prehashed_signature_verifies() {
        let keys = TrustedKeys::parse(&[REAL_PUBKEY_LINE]).unwrap();
        let id = verify_manifest(b"test", Some(REAL_SIG_TEXT.as_bytes()), &keys).unwrap();
        assert_eq!(id.to_string(), "E7620F1842B4E81F");
        assert_eq!(
            verify_manifest(b"Test", Some(REAL_SIG_TEXT.as_bytes()), &keys),
            Err(SignatureError::Invalid { key_id: id })
        );
    }

    #[test]
    fn all_three_public_key_encodings_give_the_same_key() {
        let key = TestKey::generate();
        let encodings = [key.pubkey_tauri(), key.pubkey_file(), key.pubkey_line()];
        let ids: Vec<KeyId> = encodings
            .iter()
            .map(|e| TrustedKeys::parse(&[e]).unwrap().key_ids().next().unwrap())
            .collect();
        assert!(ids.windows(2).all(|w| w[0] == w[1]));
        assert_eq!(ids[0].to_string(), key.key_id_display());
    }

    #[test]
    fn bad_key_sets_are_typed_errors() {
        assert_eq!(
            TrustedKeys::parse::<&str>(&[]).unwrap_err(),
            KeyError::Empty
        );
        let good = TestKey::generate().pubkey_tauri();
        for garbage in ["", "not a key", "RWQshort", "untrusted comment: x"] {
            let err = TrustedKeys::parse(&[good.as_str(), garbage]).unwrap_err();
            assert!(
                matches!(err, KeyError::Malformed { index: 1, .. }),
                "{garbage:?}: {err:?}"
            );
        }
    }

    #[test]
    fn missing_or_blank_signature_is_unsigned() {
        let key = TestKey::generate();
        let keys = keys_of(&[&key]);
        for sig in [None, Some(&b""[..]), Some(&b" \r\n\t"[..])] {
            assert_eq!(
                verify_manifest(b"x", sig, &keys),
                Err(SignatureError::Unsigned)
            );
        }
    }

    #[test]
    fn signature_from_an_untrusted_key_is_unknown_key_not_invalid() {
        let trusted = TestKey::generate();
        let stranger = TestKey::generate();
        let sig = stranger.sign(b"x", "t");

        assert_eq!(
            verify_manifest(b"x", Some(sig.as_bytes()), &keys_of(&[&trusted])),
            Err(SignatureError::UnknownKey {
                key_id: id_of(&stranger)
            })
        );
    }

    #[test]
    fn tampered_data_or_trusted_comment_is_invalid() {
        let key = TestKey::generate();
        let keys = keys_of(&[&key]);
        let sig = key.sign(b"original", "timestamp:1");
        let expected = Err(SignatureError::Invalid {
            key_id: id_of(&key),
        });

        assert_eq!(
            verify_manifest(b"0riginal", Some(sig.as_bytes()), &keys),
            expected
        );
        // The trusted comment is covered by the global signature.
        let forged = sig.replace("timestamp:1", "timestamp:2");
        assert_eq!(
            verify_manifest(b"original", Some(forged.as_bytes()), &keys),
            expected
        );
    }

    #[test]
    fn malformed_signature_files_are_typed_errors() {
        let key = TestKey::generate();
        let keys = keys_of(&[&key]);
        let good = key.sign(b"x", "t");
        let truncated = good.lines().take(2).collect::<Vec<_>>().join("\n");
        let cases: [(&str, Vec<u8>); 4] = [
            ("garbage", b"hello world".to_vec()),
            ("truncated", truncated.into_bytes()),
            ("non-utf8", vec![0xff, 0xfe, 0x00]),
            (
                "bad algorithm",
                key.sign_with_algo(*b"XX", b"x", "t").into_bytes(),
            ),
        ];
        for (name, bytes) in cases {
            let err = verify_manifest(b"x", Some(&bytes), &keys).expect_err(name);
            assert!(
                matches!(err, SignatureError::Malformed(_)),
                "{name}: {err:?}"
            );
        }
    }

    #[test]
    fn open_manifest_verifies_before_it_parses() {
        let key = TestKey::generate();
        let keys = keys_of(&[&key]);

        // Unsigned + unparseable: the answer is "unsigned", proving the parser never ran.
        assert_eq!(
            open_manifest(b"not json", None, &keys),
            Err(OpenError::Signature(SignatureError::Unsigned))
        );
        // Signed but not a manifest: now the parser's error surfaces.
        let sig = key.sign(b"not json", "t");
        assert!(matches!(
            open_manifest(b"not json", Some(sig.as_bytes()), &keys),
            Err(OpenError::Manifest(ManifestError::Json(_)))
        ));
        // Signed manifest: parsed and attributed to the key.
        let bytes = manifest_json("1.1.20", None).to_string().into_bytes();
        let sig = key.sign(&bytes, "t");
        let opened = open_manifest(&bytes, Some(sig.as_bytes()), &keys).unwrap();
        assert_eq!(opened.manifest.version.to_string(), "1.1.20");
        assert_eq!(opened.key_id, id_of(&key));
    }

    #[test]
    fn artifact_signature_uses_tauris_base64_of_sig_file_encoding() {
        let key = TestKey::generate();
        let keys = keys_of(&[&key]);
        let installer = vec![7u8; 4096];
        let version = Version::new(1, 1, 20);
        let field = key.tauri_signature(&installer, "timestamp:1\tfile:setup.exe\tversion:1.1.20");

        let ok = verify_artifact(&installer, &field, &keys, &version, true).unwrap();
        assert_eq!(ok.key_id, id_of(&key));
        assert_eq!(ok.signed_version.as_deref(), Some("1.1.20"));

        // Whitespace around the field (a copy/paste artefact) is tolerated.
        assert!(verify_artifact(&installer, &format!(" {field}\n"), &keys, &version, true).is_ok());

        let mut tampered = installer.clone();
        tampered[100] ^= 1;
        assert_eq!(
            verify_artifact(&tampered, &field, &keys, &version, true).unwrap_err(),
            SignatureError::Invalid {
                key_id: id_of(&key)
            }
        );

        // The raw .sig text is not what the manifest field holds.
        let raw = key.sign(&installer, "version:1.1.20");
        assert!(matches!(
            verify_artifact(&installer, &raw, &keys, &version, true),
            Err(SignatureError::Malformed(_))
        ));
        assert!(matches!(
            verify_artifact(&installer, "!!!", &keys, &version, true),
            Err(SignatureError::Malformed(_))
        ));
    }

    #[test]
    fn artifact_signed_version_must_match_the_announced_one() {
        let key = TestKey::generate();
        let keys = keys_of(&[&key]);
        let data = b"installer";
        let old_release = key.tauri_signature(data, "timestamp:1\tversion:1.1.18");
        let announced = Version::new(1, 1, 20);

        assert_eq!(
            verify_artifact(data, &old_release, &keys, &announced, false).unwrap_err(),
            SignatureError::SignedVersionMismatch {
                signed: "1.1.18".into(),
                announced: "1.1.20".into()
            }
        );

        // `v` prefix compares equal as semver, as in the plugin.
        let prefixed = key.tauri_signature(data, "version:v1.1.20");
        assert!(verify_artifact(data, &prefixed, &keys, &announced, true).is_ok());
    }

    #[test]
    fn artifact_without_signed_version_depends_on_the_require_flag() {
        let key = TestKey::generate();
        let keys = keys_of(&[&key]);
        let data = b"installer";
        let field = key.tauri_signature(data, "timestamp:1\tfile:setup.exe");
        let version = Version::new(1, 1, 20);

        assert_eq!(
            verify_artifact(data, &field, &keys, &version, false)
                .unwrap()
                .signed_version,
            None
        );
        assert_eq!(
            verify_artifact(data, &field, &keys, &version, true).unwrap_err(),
            SignatureError::MissingSignedVersion
        );
    }

    #[test]
    fn staleness_rejects_only_strictly_older_pub_dates() {
        let at = |s: &str| DateTime::parse_from_rfc3339(s).unwrap().with_timezone(&Utc);
        let last = at("2026-11-20T02:00:00Z");

        assert!(check_not_stale(at("2026-11-20T02:00:01Z"), Some(last)).is_ok());
        assert!(check_not_stale(last, Some(last)).is_ok());
        assert!(check_not_stale(at("2026-01-01T00:00:00Z"), None).is_ok());
        assert_eq!(
            check_not_stale(at("2026-11-20T01:59:59Z"), Some(last)),
            Err(StaleManifest {
                pub_date: at("2026-11-20T01:59:59Z"),
                last_accepted: last
            })
        );
    }
}
