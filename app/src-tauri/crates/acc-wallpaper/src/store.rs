//! The storage folder: wallpaper files, their previews and `current-meta.json`.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use chrono::{DateTime, Local, Utc};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};

use crate::photo::Photo;
use crate::FitMode;

pub const META_FILE: &str = "current-meta.json";
/// Stored photos kept: the current one and the ones "undo" can go back to.
pub const KEEP_PHOTOS: usize = 5;

const PHOTO_PREFIX: &str = "wallpaper-";
const PREVIEW_SUFFIX: &str = ".preview.jpg";

/// One stored photo.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    /// File name inside the storage folder.
    pub file: String,
    /// Name of the file the user picked.
    pub source_name: String,
    pub applied_at: DateTime<Utc>,
    pub width: u32,
    pub height: u32,
    /// Photos in the collage from the phone; `None` for a file picked on the PC.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub collage: Option<usize>,
}

impl Entry {
    fn preview_file(&self) -> String {
        preview_name(&self.file)
    }
}

/// `current-meta.json`.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Meta {
    /// Kept here, not in the app settings, so the fit and the photo it applies to are saved by one write.
    pub fit: FitMode,
    /// Whether `recent[0]` is the wallpaper (false after a restore).
    pub active: bool,
    /// Applied photos, newest first, at most [`KEEP_PHOTOS`].
    pub recent: Vec<Entry>,
}

impl Meta {
    pub fn current(&self) -> Option<&Entry> {
        self.recent.first().filter(|_| self.active)
    }

    pub fn activate(&mut self, entry: Entry) {
        self.recent.retain(|known| known.file != entry.file);
        self.recent.insert(0, entry);
        self.recent.truncate(KEEP_PHOTOS);
        self.active = true;
    }
}

pub struct Store {
    dir: PathBuf,
}

impl Store {
    pub fn new(dir: PathBuf) -> Self {
        Self { dir }
    }

    pub fn dir(&self) -> &Path {
        &self.dir
    }

    pub fn path_of(&self, entry: &Entry) -> PathBuf {
        self.dir.join(&entry.file)
    }

    /// A missing or unreadable file is the default: the fit is fill and nothing is applied.
    pub fn load_meta(&self) -> Meta {
        read_json(&self.dir.join(META_FILE)).unwrap_or_default()
    }

    pub fn save_meta(&self, meta: &Meta) -> io::Result<()> {
        write_json(&self.dir.join(META_FILE), meta)
    }

    /// Writes the photo and its preview under a new name.
    pub fn add(&self, photo: &Photo, source: &Path, now: DateTime<Local>) -> io::Result<Entry> {
        fs::create_dir_all(&self.dir)?;
        let stamp = now.format("%Y%m%d-%H%M%S");
        let file = (0..)
            .map(|n| match n {
                0 => format!("{PHOTO_PREFIX}{stamp}.{}", photo.extension),
                n => format!("{PHOTO_PREFIX}{stamp}-{n}.{}", photo.extension),
            })
            // The preview drops the extension, so its name has to be free too.
            .find(|name| {
                !self.dir.join(name).exists() && !self.dir.join(preview_name(name)).exists()
            })
            .expect("an unused number");
        let entry = Entry {
            file,
            source_name: source
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .into_owned(),
            applied_at: now.with_timezone(&Utc),
            width: photo.width,
            height: photo.height,
            collage: None,
        };
        let written = fs::write(self.path_of(&entry), &photo.bytes)
            .and_then(|()| fs::write(self.dir.join(entry.preview_file()), &photo.preview));
        if written.is_err() {
            self.remove(&entry);
        }
        written.map(|()| entry)
    }

    pub fn remove(&self, entry: &Entry) {
        let _ = fs::remove_file(self.path_of(entry));
        let _ = fs::remove_file(self.dir.join(entry.preview_file()));
    }

    pub fn preview(&self, entry: &Entry) -> Option<Vec<u8>> {
        fs::read(self.dir.join(entry.preview_file())).ok()
    }

    /// Deletes stored photos `meta` no longer lists. Only this store's own names are touched.
    pub fn prune(&self, meta: &Meta) {
        let Ok(files) = fs::read_dir(&self.dir) else {
            return;
        };
        for file in files.flatten() {
            let name = file.file_name().to_string_lossy().into_owned();
            let listed = meta
                .recent
                .iter()
                .any(|entry| entry.file == name || entry.preview_file() == name);
            if name.starts_with(PHOTO_PREFIX) && !listed {
                if let Err(error) = fs::remove_file(file.path()) {
                    tracing::warn!(%error, name, "wallpaper: old photo could not be deleted");
                }
            }
        }
    }
}

fn preview_name(file: &str) -> String {
    let stem = file.rsplit_once('.').map_or(file, |(stem, _)| stem);
    format!("{stem}{PREVIEW_SUFFIX}")
}

pub fn read_json<T: DeserializeOwned>(path: &Path) -> Option<T> {
    let bytes = match fs::read(path) {
        Ok(bytes) => bytes,
        Err(error) => {
            if error.kind() != io::ErrorKind::NotFound {
                tracing::warn!(%error, path = %path.display(), "wallpaper: file could not be read");
            }
            return None;
        }
    };
    serde_json::from_slice(&bytes)
        .inspect_err(|error| {
            tracing::warn!(%error, path = %path.display(), "wallpaper: file is corrupt, ignored");
        })
        .ok()
}

/// Write then rename, so a crash never leaves half a file.
pub fn write_json<T: Serialize>(path: &Path, value: &T) -> io::Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, serde_json::to_vec_pretty(value)?)?;
    fs::rename(&tmp, path).inspect_err(|_| {
        let _ = fs::remove_file(&tmp);
    })
}

#[cfg(test)]
mod tests {
    use chrono::TimeZone;

    use super::*;

    fn photo(extension: &'static str) -> Photo {
        Photo {
            bytes: b"photo".to_vec(),
            extension,
            width: 4,
            height: 3,
            preview: b"preview".to_vec(),
        }
    }

    fn at(second: u32) -> DateTime<Local> {
        Local.with_ymd_and_hms(2026, 12, 20, 9, 58, second).unwrap()
    }

    fn names(store: &Store) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(store.dir())
            .unwrap()
            .map(|file| file.unwrap().file_name().into_string().unwrap())
            .collect();
        names.sort();
        names
    }

    #[test]
    fn names_photos_by_time_and_never_reuses_a_name() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path().join("wallpaper"));
        let source = Path::new("/pictures/매장 앞.jpg");

        let first = store.add(&photo("jpg"), source, at(0)).unwrap();
        let second = store.add(&photo("jpg"), source, at(0)).unwrap();
        let other_format = store.add(&photo("png"), source, at(0)).unwrap();

        assert_eq!(first.file, "wallpaper-20261220-095800.jpg");
        assert_eq!(second.file, "wallpaper-20261220-095800-1.jpg");
        assert_eq!(other_format.file, "wallpaper-20261220-095800-2.png");
        assert_eq!(first.source_name, "매장 앞.jpg");
        assert_eq!(store.preview(&other_format).unwrap(), b"preview");
    }

    #[test]
    fn meta_round_trips_and_a_corrupt_file_reads_as_default() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path().to_path_buf());
        assert_eq!(store.load_meta(), Meta::default());

        let mut meta = Meta {
            fit: FitMode::Span,
            ..Meta::default()
        };
        meta.activate(store.add(&photo("jpg"), Path::new("a.jpg"), at(0)).unwrap());
        store.save_meta(&meta).unwrap();
        assert_eq!(store.load_meta(), meta);

        fs::write(dir.path().join(META_FILE), b"{ not json").unwrap();
        assert_eq!(store.load_meta(), Meta::default());
    }

    #[test]
    fn prune_keeps_the_recent_photos_and_every_foreign_file() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path().to_path_buf());
        fs::write(dir.path().join("backup-original.jpg"), b"x").unwrap();
        let mut meta = Meta::default();
        for second in 0..8 {
            let entry = store
                .add(&photo("jpg"), Path::new("a.jpg"), at(second))
                .unwrap();
            meta.activate(entry);
        }
        store.prune(&meta);

        assert_eq!(meta.recent.len(), KEEP_PHOTOS);
        let names = names(&store);
        assert_eq!(names.len(), 1 + 2 * KEEP_PHOTOS, "{names:?}");
        assert!(names.contains(&"backup-original.jpg".to_owned()));
        assert!(names.contains(&"wallpaper-20261220-095803.jpg".to_owned()));
        assert!(!names.contains(&"wallpaper-20261220-095802.jpg".to_owned()));
    }
}
