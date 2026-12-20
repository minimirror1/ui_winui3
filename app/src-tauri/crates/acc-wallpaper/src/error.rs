use std::io;

use thiserror::Error;

/// Every `Display` starts with a stable code and a colon; `app/src/ipc/wallpaper.ts` picks the
/// localized sentence by that code and shows the rest only as detail.
#[derive(Debug, Error)]
pub enum WallpaperError {
    #[error("WALLPAPER_UNSUPPORTED: the wallpaper cannot be changed on this operating system")]
    Unsupported,
    #[error("WALLPAPER_POLICY_LOCKED: wallpaper changes are locked by policy")]
    PolicyLocked,
    #[error("WALLPAPER_READ: the photo could not be read: {0}")]
    Read(#[source] io::Error),
    #[error("WALLPAPER_UNSUPPORTED_FORMAT: not a JPG, PNG, BMP or WebP photo")]
    UnsupportedFormat,
    #[error("WALLPAPER_TOO_LARGE: the photo is too large: {0}")]
    TooLarge(String),
    #[error("WALLPAPER_DECODE: the photo could not be decoded: {0}")]
    Decode(String),
    #[error("WALLPAPER_COLLAGE: the collage could not be made: {0}")]
    Collage(&'static str),
    #[error("WALLPAPER_STORAGE: the wallpaper folder could not be used: {0}")]
    Storage(#[source] io::Error),
    #[error("WALLPAPER_APPLY: the wallpaper could not be applied: {0}")]
    Apply(#[source] io::Error),
    #[error("WALLPAPER_NO_BACKUP: there is no backup to restore")]
    NoBackup,
    #[error("WALLPAPER_BACKUP_MISSING: the backed-up wallpaper file no longer exists")]
    BackupMissing,
    #[error("WALLPAPER_FIREWALL_NOT_ALLOWED: the upload port is not open in Windows Firewall")]
    FirewallNotAllowed,
    #[error("WALLPAPER_NO_NETWORK: this PC has no network address a phone could reach")]
    NoNetwork,
    #[error("WALLPAPER_PORT_IN_USE: port {0} is used by another program")]
    PortInUse(u16),
    #[error("WALLPAPER_SERVER: the upload server could not start: {0}")]
    Server(#[source] io::Error),
    #[error("WALLPAPER_INVALID: {0}")]
    Invalid(&'static str),
    #[error("WALLPAPER_ELEVATION_BUSY: an administrator prompt is already open")]
    ElevationBusy,
}
