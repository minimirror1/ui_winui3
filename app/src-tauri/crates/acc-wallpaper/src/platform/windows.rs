use std::ffi::c_void;
use std::io;
use std::path::{Path, PathBuf};

use windows_sys::Win32::UI::WindowsAndMessaging::{
    GetSystemMetrics, SystemParametersInfoW, SM_CXSCREEN, SM_CYSCREEN, SPIF_SENDCHANGE,
    SPIF_UPDATEINIFILE, SPI_SETDESKWALLPAPER,
};
use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_READ, KEY_SET_VALUE};
use winreg::RegKey;

use super::{Desktop, DesktopState, Monitor, FALLBACK_MONITOR};
use crate::RegistryStyle;

const DESKTOP_KEY: &str = r"Control Panel\Desktop";
const PATH_VALUE: &str = "WallPaper";
const STYLE_VALUE: &str = "WallpaperStyle";
const TILE_VALUE: &str = "TileWallpaper";

const POLICY_ACTIVE_DESKTOP: &str =
    r"Software\Microsoft\Windows\CurrentVersion\Policies\ActiveDesktop";
const POLICY_SYSTEM: &str = r"Software\Microsoft\Windows\CurrentVersion\Policies\System";

/// The current user's desktop: `SystemParametersInfoW` + `HKCU\Control Panel\Desktop`.
#[derive(Debug, Clone, Copy)]
pub struct WindowsDesktop;

impl WindowsDesktop {
    pub fn new(_storage_dir: &Path) -> Self {
        Self
    }
}

impl Desktop for WindowsDesktop {
    fn supported(&self) -> bool {
        true
    }

    /// "Prevent changing desktop background" or a wallpaper fixed by policy. Windows accepts the
    /// API call in both cases and then shows its own picture, so it has to be asked first.
    fn policy_locked(&self) -> bool {
        [HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE]
            .into_iter()
            .map(RegKey::predef)
            .any(|hive| {
                let no_change = hive
                    .open_subkey(POLICY_ACTIVE_DESKTOP)
                    .and_then(|key| key.get_value::<u32, _>("NoChangingWallPaper"))
                    .is_ok_and(|value| value != 0);
                let fixed = hive
                    .open_subkey(POLICY_SYSTEM)
                    .and_then(|key| key.get_value::<String, _>("Wallpaper"))
                    .is_ok_and(|value| !value.is_empty());
                no_change || fixed
            })
    }

    fn primary_monitor(&self) -> Monitor {
        // SAFETY: no pointers; returns 0 on failure.
        let (width, height) =
            unsafe { (GetSystemMetrics(SM_CXSCREEN), GetSystemMetrics(SM_CYSCREEN)) };
        match (u32::try_from(width), u32::try_from(height)) {
            (Ok(width), Ok(height)) if width > 0 && height > 0 => Monitor { width, height },
            _ => FALLBACK_MONITOR,
        }
    }

    fn read(&self) -> io::Result<DesktopState> {
        let key = RegKey::predef(HKEY_CURRENT_USER).open_subkey(DESKTOP_KEY)?;
        Ok(DesktopState {
            path: read_string(&key, PATH_VALUE)?.unwrap_or_default(),
            style: read_style(&key)?,
        })
    }

    fn apply(&self, state: &DesktopState) -> io::Result<()> {
        let key = RegKey::predef(HKEY_CURRENT_USER)
            .open_subkey_with_flags(DESKTOP_KEY, KEY_READ | KEY_SET_VALUE)?;
        let before = read_style(&key)?;
        // The call below reads the style from the registry, so it goes first.
        let applied = write_style(&key, &state.style).and_then(|()| set_wallpaper(&state.path));
        if applied.is_err() {
            if let Err(error) = write_style(&key, &before) {
                tracing::warn!(%error, "wallpaper: the previous style could not be put back");
            }
        }
        applied
    }

    fn cached_picture(&self) -> Option<PathBuf> {
        std::env::var_os("APPDATA").map(|appdata| {
            PathBuf::from(appdata).join(r"Microsoft\Windows\Themes\TranscodedWallpaper")
        })
    }
}

fn set_wallpaper(path: &str) -> io::Result<()> {
    let wide: Vec<u16> = path.encode_utf16().chain(Some(0)).collect();
    // SAFETY: `wide` is NUL-terminated UTF-16 that outlives the call, which only reads it.
    let ok = unsafe {
        SystemParametersInfoW(
            SPI_SETDESKWALLPAPER,
            0,
            wide.as_ptr() as *mut c_void,
            SPIF_UPDATEINIFILE | SPIF_SENDCHANGE,
        )
    };
    if ok == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

fn read_style(key: &RegKey) -> io::Result<RegistryStyle> {
    Ok(RegistryStyle {
        wallpaper_style: read_string(key, STYLE_VALUE)?,
        tile_wallpaper: read_string(key, TILE_VALUE)?,
    })
}

fn write_style(key: &RegKey, style: &RegistryStyle) -> io::Result<()> {
    for (name, value) in [
        (STYLE_VALUE, &style.wallpaper_style),
        (TILE_VALUE, &style.tile_wallpaper),
    ] {
        match value {
            Some(value) => key.set_value(name, value)?,
            None => absent_is_none(key.delete_value(name)).map(drop)?,
        }
    }
    Ok(())
}

fn read_string(key: &RegKey, name: &str) -> io::Result<Option<String>> {
    absent_is_none(key.get_value(name))
}

fn absent_is_none<T>(result: io::Result<T>) -> io::Result<Option<T>> {
    match result {
        Ok(value) => Ok(Some(value)),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error),
    }
}
