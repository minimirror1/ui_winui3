//! The checks a phone's file and wallpaper requests pass before the [`Host`] sees them, shared by
//! the app and [`crate::dev::SimHost`] so both judge alike.
//!
//! [`Host`]: crate::host::Host

use chrono::SecondsFormat;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

/// `acc_protocol::motion::MAX_MOTION_FILE_BYTES`: the device refuses anything larger, so the phone
/// is refused before the upload instead of after it (the app crate's test pins the two together).
pub const MAX_MOTION_BYTES: usize = 2 * 1024 * 1024;
/// The device folder motion files live in (`acc_protocol::motion::MOTION_DIR`).
pub const MOTION_DIR: &str = "Motion/";
/// One wallpaper photo (`acc_wallpaper::upload::MAX_PHOTO_BYTES`); the page scales photos down
/// first, so a real one is far smaller.
pub const MAX_PHOTO_BYTES: usize = 16 * 1024 * 1024;
/// A text file the phone sends back. The device's own limit is a few KiB
/// (`firmware::validate_file_request` judges that); this only bounds the request.
pub const MAX_TEXT_BODY_BYTES: usize = 256 * 1024;
/// Longer paths are refused outright (the firmware's path buffer is far shorter).
const MAX_PATH_BYTES: usize = 128;

/// The version a phone read: SHA-256 of the content exactly as the device sent it, hex.
pub fn content_hash(content: &str) -> String {
    Sha256::digest(content.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// A device path a phone may name: relative, `/`-separated, no empty, `.` or `..` segment, no
/// backslash and no control character. The host additionally requires it to be in the device's
/// own listing, so this only keeps traversal and garbage away from the wire.
pub fn valid_device_path(path: &str) -> bool {
    !path.is_empty()
        && path.len() <= MAX_PATH_BYTES
        && !path.contains('\\')
        && !path.chars().any(char::is_control)
        && path
            .split('/')
            .all(|segment| !segment.is_empty() && segment != "." && segment != "..")
}

/// `Motion/<name>` for a motion file name a phone sent, or `None`: one plain segment (what
/// `is_motion_file_path` accepts), not hidden, and short enough for the firmware.
pub fn motion_path(name: &str) -> Option<String> {
    let name = name.trim();
    let ok = !name.is_empty()
        && name.len() <= 64
        && !name.starts_with('.')
        && !name.contains('/')
        && valid_device_path(name);
    ok.then(|| format!("{MOTION_DIR}{name}"))
}

/// A photo the wallpaper accepts from a phone (`photo::phone_format`: JPEG, PNG, WebP), by its
/// first bytes; the decoder checks the rest when the collage is made.
pub fn is_phone_photo(bytes: &[u8]) -> bool {
    bytes.starts_with(&[0xFF, 0xD8, 0xFF])
        || bytes.starts_with(b"\x89PNG\r\n\x1a\n")
        || (bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP")
}

/// The stable code of a `WallpaperError` text (`WALLPAPER_NO_BACKUP: …` → `WALLPAPER_NO_BACKUP`).
pub fn wallpaper_error_code(text: &str) -> &str {
    text.split_once(':')
        .map(|(code, _)| code)
        .filter(|code| code.starts_with("WALLPAPER_"))
        .unwrap_or("WALLPAPER_UNKNOWN")
}

/// What the phone's 바탕화면 tab shows. Leaves out the PC's folder and file paths.
pub fn wallpaper_json(status: &acc_wallpaper::Status) -> Value {
    let rfc = |at: chrono::DateTime<chrono::Utc>| at.to_rfc3339_opts(SecondsFormat::Secs, true);
    json!({
        "supported": status.supported,
        "policyLocked": status.policy_locked,
        "current": status.current.as_ref().map(|current| json!({
            "fileName": current.file_name,
            "appliedAt": rfc(current.applied_at),
            "width": current.width,
            "height": current.height,
            "collageCount": current.collage,
            "preview": current.preview,
        })),
        "hasBackup": status.backup_taken_at.is_some(),
        "backupAt": status.backup_taken_at.map(rfc),
        "fitMode": status.fit,
        "monitor": {"width": status.monitor.width, "height": status.monitor.height},
        "layouts": acc_wallpaper::collage::LAYOUTS,
        "maxPhotos": acc_wallpaper::collage::MAX_PHOTOS,
        "maxPhotoBytes": MAX_PHOTO_BYTES,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn device_paths_refuse_traversal_and_garbage() {
        for good in ["Setting/MT_SC.TXT", "Motion/a.bin", "A", "Media/sub/x.txt"] {
            assert!(valid_device_path(good), "{good}");
        }
        for bad in [
            "", "/etc/passwd", "../x", "Setting/../MT_SC.TXT", "a/./b", "a//b", "a\\b",
            "C:\\x", "a\0b", "a\nb", "Setting/", &"x".repeat(129),
        ] {
            assert!(!valid_device_path(bad), "{bad:?}");
        }
    }

    #[test]
    fn motion_names_stay_one_segment_under_motion() {
        assert_eq!(motion_path("wave.bin").as_deref(), Some("Motion/wave.bin"));
        assert_eq!(motion_path(" wave.bin ").as_deref(), Some("Motion/wave.bin"));
        for bad in ["", "..", ".hidden", "a/b", "../Setting/MT_SC.TXT", "a\\b", &"x".repeat(65)] {
            assert_eq!(motion_path(bad), None, "{bad:?}");
        }
    }

    #[test]
    fn hashes_and_photo_sniffing() {
        assert_eq!(content_hash("").len(), 64);
        assert_ne!(content_hash("a\r\n"), content_hash("a\n"));
        assert!(is_phone_photo(&[0xFF, 0xD8, 0xFF, 0xE0]));
        assert!(is_phone_photo(b"\x89PNG\r\n\x1a\n...."));
        assert!(is_phone_photo(b"RIFF\0\0\0\0WEBPVP8 "));
        assert!(!is_phone_photo(b"GIF89a"));
        assert_eq!(wallpaper_error_code("WALLPAPER_NO_BACKUP: none"), "WALLPAPER_NO_BACKUP");
        assert_eq!(wallpaper_error_code("boom"), "WALLPAPER_UNKNOWN");
    }
}
