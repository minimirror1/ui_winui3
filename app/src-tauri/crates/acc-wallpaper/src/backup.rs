//! The wallpaper from before ACC first changed it: `backup-meta.json` + a copy of its file.

use std::fs;
use std::io::{self, Read};
use std::path::{Path, PathBuf};

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

use crate::store::{read_json, write_json};
use crate::{Desktop, DesktopState, WallpaperError};

pub const META_FILE: &str = "backup-meta.json";
const COPY_STEM: &str = "backup-original";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Backup {
    pub taken_at: DateTime<Utc>,
    pub desktop: DesktopState,
    /// File name of the copy in the storage folder; `None` when the desktop had no picture or its
    /// file could not be copied.
    pub copy: Option<String>,
}

pub fn load(dir: &Path) -> Option<Backup> {
    read_json(&dir.join(META_FILE))
}

/// Records the desktop as it is, unless a backup exists. `true` when one was taken now.
///
/// A desktop already showing a file of ours (the backup was lost) is not "before ACC": skipped.
pub fn take_once(
    dir: &Path,
    desktop: &impl Desktop,
    now: DateTime<Utc>,
) -> Result<bool, WallpaperError> {
    if load(dir).is_some() {
        return Ok(false);
    }
    let state = desktop.read().map_err(WallpaperError::Apply)?;
    // Windows may hand a path back in another case.
    let lower = |path: &str| PathBuf::from(path.to_lowercase());
    if lower(&state.path).starts_with(lower(&dir.to_string_lossy())) {
        return Ok(false);
    }
    fs::create_dir_all(dir).map_err(WallpaperError::Storage)?;
    let backup = Backup {
        taken_at: now,
        copy: copy_picture(dir, desktop, &state.path),
        desktop: state,
    };
    write_json(&dir.join(META_FILE), &backup).map_err(WallpaperError::Storage)?;
    Ok(true)
}

/// Undoes [`take_once`] when the apply it was for failed: the desktop is still the user's own, and
/// may change before the next try.
pub fn discard(dir: &Path) {
    if let Some(copy) = load(dir).and_then(|backup| backup.copy) {
        let _ = fs::remove_file(dir.join(copy));
    }
    let _ = fs::remove_file(dir.join(META_FILE));
}

/// What to hand back to the desktop. The original path is used only while that file still holds the
/// backed-up picture: Windows' own `TranscodedWallpaper` is overwritten by every wallpaper change.
pub fn restore_target(dir: &Path, backup: &Backup) -> Result<DesktopState, WallpaperError> {
    let original = Path::new(&backup.desktop.path);
    let copy = backup
        .copy
        .as_ref()
        .map(|name| dir.join(name))
        .filter(|path| path.is_file());
    let path = match copy {
        _ if backup.desktop.path.is_empty() => original.to_path_buf(),
        Some(copy) if same_contents(original, &copy) => original.to_path_buf(),
        Some(copy) => copy,
        None if original.is_file() => original.to_path_buf(),
        None => return Err(WallpaperError::BackupMissing),
    };
    Ok(DesktopState {
        path: path.to_string_lossy().into_owned(),
        style: backup.desktop.style.clone(),
    })
}

fn copy_picture(dir: &Path, desktop: &impl Desktop, path: &str) -> Option<String> {
    if path.is_empty() {
        return None;
    }
    let source = Some(PathBuf::from(path))
        .filter(|path| path.is_file())
        .or_else(|| desktop.cached_picture().filter(|path| path.is_file()))?;
    let name = format!("{COPY_STEM}.{}", extension(&source));
    match fs::copy(&source, dir.join(&name)) {
        Ok(_) => Some(name),
        Err(error) => {
            tracing::warn!(%error, "wallpaper: the original picture could not be copied");
            let _ = fs::remove_file(dir.join(&name));
            None
        }
    }
}

/// From the content: `TranscodedWallpaper` has no extension.
fn extension(path: &Path) -> String {
    let mut head = [0; 64];
    let read = fs::File::open(path).and_then(|mut file| file.read(&mut head));
    read.ok()
        .and_then(|len| image::guess_format(&head[..len]).ok())
        .and_then(|format| format.extensions_str().first().map(|ext| (*ext).to_owned()))
        .or_else(|| {
            path.extension()
                .map(|ext| ext.to_string_lossy().into_owned())
        })
        .unwrap_or_else(|| "img".to_owned())
}

fn same_contents(a: &Path, b: &Path) -> bool {
    let compare = || -> io::Result<bool> {
        Ok(fs::metadata(a)?.len() == fs::metadata(b)?.len() && fs::read(a)? == fs::read(b)?)
    };
    compare().unwrap_or(false)
}
