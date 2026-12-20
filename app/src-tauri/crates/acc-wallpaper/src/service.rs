use std::path::{Path, PathBuf};

use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use chrono::{DateTime, Local, Utc};
use image::RgbImage;

use crate::store::{Entry, Meta, Store};
use crate::{backup, photo, Desktop, DesktopState, FitMode, Monitor, WallpaperError};

/// The wallpaper ACC applied, while it is still the one on the desktop.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CurrentWallpaper {
    pub path: PathBuf,
    /// Name of the file the user picked.
    pub file_name: String,
    pub applied_at: DateTime<Utc>,
    pub width: u32,
    pub height: u32,
    /// Photos in the collage from the phone; `None` for a file picked on the PC.
    pub collage: Option<usize>,
    /// `data:image/jpeg;base64,…`, at most 1280×720.
    pub preview: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Status {
    pub supported: bool,
    pub policy_locked: bool,
    pub current: Option<CurrentWallpaper>,
    /// When the pre-ACC wallpaper was backed up; `None` when there is no backup.
    pub backup_taken_at: Option<DateTime<Utc>>,
    pub fit: FitMode,
    pub storage_dir: PathBuf,
    pub monitor: Monitor,
}

/// The wallpaper rules over one storage folder. Not synchronized: the caller runs one call at a time.
pub struct WallpaperService<D> {
    store: Store,
    desktop: D,
}

impl<D: Desktop> WallpaperService<D> {
    pub fn new(storage_dir: PathBuf, desktop: D) -> Self {
        Self {
            store: Store::new(storage_dir),
            desktop,
        }
    }

    pub fn status(&self) -> Status {
        let meta = self.store.load_meta();
        Status {
            supported: self.desktop.supported(),
            policy_locked: self.desktop.policy_locked(),
            current: self.shown(&meta).map(|entry| CurrentWallpaper {
                path: self.store.path_of(entry),
                file_name: entry.source_name.clone(),
                applied_at: entry.applied_at,
                width: entry.width,
                height: entry.height,
                collage: entry.collage,
                preview: self
                    .store
                    .preview(entry)
                    .map(|jpeg| format!("data:image/jpeg;base64,{}", STANDARD.encode(jpeg))),
            }),
            backup_taken_at: backup::load(self.store.dir()).map(|backup| backup.taken_at),
            fit: meta.fit,
            storage_dir: self.store.dir().to_path_buf(),
            monitor: self.desktop.primary_monitor(),
        }
    }

    /// Applies the photo at `path`. A path from an earlier [`CurrentWallpaper`] (undo) goes back to
    /// that stored photo under its original name instead of storing it again.
    pub fn set_from_file(
        &self,
        path: &Path,
        fit: FitMode,
        now: DateTime<Local>,
    ) -> Result<(), WallpaperError> {
        self.check_allowed()?;
        let mut meta = self.store.load_meta();
        let stored = meta
            .recent
            .iter()
            .find(|entry| self.store.path_of(entry) == path)
            .cloned();
        let is_new = stored.is_none();
        let entry = match stored {
            Some(entry) => Entry {
                applied_at: now.with_timezone(&Utc),
                ..entry
            },
            None => self
                .store
                .add(&photo::load(path)?, path, now)
                .map_err(WallpaperError::Storage)?,
        };
        self.activate(&mut meta, entry, is_new, fit, now)
    }

    /// Applies a collage of `count` phone photos. It is exactly the monitor's size, so "fill" shows
    /// it untouched there.
    pub fn set_collage(
        &self,
        collage: RgbImage,
        count: usize,
        now: DateTime<Local>,
    ) -> Result<(), WallpaperError> {
        self.check_allowed()?;
        let mut meta = self.store.load_meta();
        let entry = Entry {
            collage: Some(count),
            ..self
                .store
                .add(
                    &photo::from_collage(collage)?,
                    Path::new("collage.jpg"),
                    now,
                )
                .map_err(WallpaperError::Storage)?
        };
        self.activate(&mut meta, entry, true, FitMode::Fill, now)
    }

    /// Puts a stored photo on the desktop and records it; a new one that fails is deleted again.
    fn activate(
        &self,
        meta: &mut Meta,
        entry: Entry,
        is_new: bool,
        fit: FitMode,
        now: DateTime<Local>,
    ) -> Result<(), WallpaperError> {
        let applied = self.back_up_and_apply(&entry, fit, now);
        if applied.is_err() && is_new {
            self.store.remove(&entry);
        }
        applied?;

        meta.fit = fit;
        meta.activate(entry);
        self.store
            .save_meta(meta)
            .map_err(WallpaperError::Storage)?;
        self.store.prune(meta);
        Ok(())
    }

    /// Saves the fit, after re-applying the current wallpaper with it when there is one.
    pub fn set_fit_mode(&self, fit: FitMode) -> Result<(), WallpaperError> {
        self.check_allowed()?;
        let mut meta = self.store.load_meta();
        if let Some(entry) = self.shown(&meta) {
            self.apply(entry, fit)?;
        }
        meta.fit = fit;
        self.store.save_meta(&meta).map_err(WallpaperError::Storage)
    }

    /// Goes back to the wallpaper from before ACC. The backup stays, so this can be repeated.
    pub fn restore_previous(&self) -> Result<(), WallpaperError> {
        self.check_allowed()?;
        let dir = self.store.dir();
        let backup = backup::load(dir).ok_or(WallpaperError::NoBackup)?;
        let target = backup::restore_target(dir, &backup)?;
        self.desktop.apply(&target).map_err(WallpaperError::Apply)?;

        let mut meta = self.store.load_meta();
        meta.active = false;
        self.store.save_meta(&meta).map_err(WallpaperError::Storage)
    }

    fn check_allowed(&self) -> Result<(), WallpaperError> {
        if !self.desktop.supported() {
            return Err(WallpaperError::Unsupported);
        }
        if self.desktop.policy_locked() {
            return Err(WallpaperError::PolicyLocked);
        }
        Ok(())
    }

    /// `meta`'s current photo, unless the desktop has since been changed outside ACC.
    fn shown<'m>(&self, meta: &'m Meta) -> Option<&'m Entry> {
        let entry = meta.current()?;
        match self.desktop.read() {
            Ok(state) => same_path(&state.path, &self.store.path_of(entry)).then_some(entry),
            Err(error) => {
                tracing::warn!(%error, "wallpaper: the desktop could not be read");
                Some(entry)
            }
        }
    }

    fn back_up_and_apply(
        &self,
        entry: &Entry,
        fit: FitMode,
        now: DateTime<Local>,
    ) -> Result<(), WallpaperError> {
        let dir = self.store.dir();
        let taken = backup::take_once(dir, &self.desktop, now.with_timezone(&Utc))?;
        let applied = self.apply(entry, fit);
        if applied.is_err() && taken {
            backup::discard(dir);
        }
        applied
    }

    fn apply(&self, entry: &Entry, fit: FitMode) -> Result<(), WallpaperError> {
        self.desktop
            .apply(&DesktopState {
                path: self.store.path_of(entry).to_string_lossy().into_owned(),
                style: fit.registry_style(),
            })
            .map_err(WallpaperError::Apply)
    }
}

/// Windows paths ignore case, and Windows may hand the path back in another one.
fn same_path(shown: &str, ours: &Path) -> bool {
    shown.to_lowercase() == ours.to_string_lossy().to_lowercase()
}

#[cfg(test)]
mod tests {
    use std::cell::{Cell, RefCell};
    use std::fs;
    use std::io;
    use std::rc::Rc;

    use chrono::TimeZone;
    use image::ImageFormat;

    use super::*;
    use crate::photo::tests::encoded;
    use crate::platform::{SimulatedDesktop, FALLBACK_MONITOR};
    use crate::RegistryStyle;

    #[derive(Default)]
    struct Fake {
        state: RefCell<DesktopState>,
        locked: Cell<bool>,
        unsupported: Cell<bool>,
        fail_apply: Cell<bool>,
        cached: RefCell<Option<PathBuf>>,
    }

    impl Desktop for Rc<Fake> {
        fn supported(&self) -> bool {
            !self.unsupported.get()
        }
        fn policy_locked(&self) -> bool {
            self.locked.get()
        }
        fn primary_monitor(&self) -> Monitor {
            FALLBACK_MONITOR
        }
        fn read(&self) -> io::Result<DesktopState> {
            Ok(self.state.borrow().clone())
        }
        fn apply(&self, state: &DesktopState) -> io::Result<()> {
            if self.fail_apply.get() {
                return Err(io::Error::other("refused"));
            }
            *self.state.borrow_mut() = state.clone();
            Ok(())
        }
        fn cached_picture(&self) -> Option<PathBuf> {
            self.cached.borrow().clone()
        }
    }

    struct Rig {
        dir: tempfile::TempDir,
        desktop: Rc<Fake>,
        service: WallpaperService<Rc<Fake>>,
    }

    impl Rig {
        /// A desktop showing the user's own `original.jpg`, centred.
        fn new() -> Self {
            let dir = tempfile::tempdir().unwrap();
            let original = dir.path().join("original.jpg");
            fs::write(&original, encoded(ImageFormat::Jpeg, 30, 20)).unwrap();
            let desktop = Rc::new(Fake::default());
            *desktop.state.borrow_mut() = DesktopState {
                path: original.to_string_lossy().into_owned(),
                style: FitMode::Center.registry_style(),
            };
            let service = WallpaperService::new(dir.path().join("wallpaper"), desktop.clone());
            Self {
                dir,
                desktop,
                service,
            }
        }

        fn photo(&self, name: &str) -> PathBuf {
            let path = self.dir.path().join(name);
            fs::write(&path, encoded(ImageFormat::Jpeg, 64, 36)).unwrap();
            path
        }

        fn shown(&self) -> DesktopState {
            self.desktop.state.borrow().clone()
        }

        fn stored_files(&self) -> usize {
            fs::read_dir(self.dir.path().join("wallpaper")).map_or(0, Iterator::count)
        }
    }

    fn at(minute: u32) -> DateTime<Local> {
        Local.with_ymd_and_hms(2026, 12, 20, 9, minute, 0).unwrap()
    }

    #[test]
    fn status_before_the_first_apply() {
        let rig = Rig::new();
        let status = rig.service.status();
        assert!(status.supported);
        assert!(!status.policy_locked);
        assert_eq!(status.current, None);
        assert_eq!(status.backup_taken_at, None);
        assert_eq!(status.fit, FitMode::Fill);
        assert_eq!(status.monitor, FALLBACK_MONITOR);
        assert_eq!(status.storage_dir, rig.dir.path().join("wallpaper"));
        assert_eq!(rig.stored_files(), 0, "reading the status writes nothing");
    }

    #[test]
    fn applies_a_photo_and_reports_it() {
        let rig = Rig::new();
        rig.service
            .set_from_file(&rig.photo("봄.jpg"), FitMode::Fit, at(0))
            .unwrap();

        let status = rig.service.status();
        let current = status.current.expect("a current wallpaper");
        assert_eq!(current.file_name, "봄.jpg");
        assert_eq!((current.width, current.height), (64, 36));
        assert_eq!(current.applied_at, at(0));
        assert!(current.path.starts_with(&status.storage_dir) && current.path.is_file());
        assert!(current
            .preview
            .unwrap()
            .starts_with("data:image/jpeg;base64,/9j/"));
        assert_eq!(status.fit, FitMode::Fit);
        assert_eq!(status.backup_taken_at, Some(at(0).with_timezone(&Utc)));

        assert_eq!(rig.shown().path, current.path.to_string_lossy());
        assert_eq!(rig.shown().style, FitMode::Fit.registry_style());
    }

    #[test]
    fn a_collage_is_backed_up_filled_and_can_be_undone_like_a_photo() {
        let rig = Rig::new();
        let original = rig.shown();
        rig.service
            .set_from_file(&rig.photo("a.jpg"), FitMode::Center, at(0))
            .unwrap();
        let photo = rig.service.status().current.unwrap();

        rig.service
            .set_collage(RgbImage::new(1920, 1080), 6, at(1))
            .unwrap();
        let status = rig.service.status();
        let collage = status.current.unwrap();
        assert_eq!(collage.collage, Some(6));
        assert_eq!((collage.width, collage.height), (1920, 1080));
        assert!(collage.preview.is_some());
        assert_eq!(status.fit, FitMode::Fill);
        assert_eq!(rig.shown().style, FitMode::Fill.registry_style());

        // Undo, and back again: the stored collage is still known as one.
        rig.service
            .set_from_file(&photo.path, FitMode::Center, at(2))
            .unwrap();
        assert_eq!(rig.service.status().current.unwrap().collage, None);
        rig.service
            .set_from_file(&collage.path, FitMode::Fill, at(3))
            .unwrap();
        assert_eq!(rig.service.status().current.unwrap().collage, Some(6));
        rig.service.restore_previous().unwrap();
        assert_eq!(rig.shown(), original);
    }

    #[test]
    fn a_first_collage_takes_the_backup_and_a_refused_one_leaves_nothing() {
        let rig = Rig::new();
        rig.desktop.fail_apply.set(true);
        let collage = || RgbImage::new(64, 36);
        assert!(matches!(
            rig.service.set_collage(collage(), 2, at(0)),
            Err(WallpaperError::Apply(_))
        ));
        assert_eq!(rig.stored_files(), 0);
        rig.desktop.fail_apply.set(false);
        rig.service.set_collage(collage(), 2, at(1)).unwrap();
        assert_eq!(
            rig.service.status().backup_taken_at,
            Some(at(1).with_timezone(&Utc))
        );
    }

    #[test]
    fn backs_up_once_and_restores_the_original() {
        let rig = Rig::new();
        let original = rig.shown();
        rig.service
            .set_from_file(&rig.photo("a.jpg"), FitMode::Fill, at(0))
            .unwrap();
        rig.service
            .set_from_file(&rig.photo("b.jpg"), FitMode::Fill, at(1))
            .unwrap();
        assert_eq!(
            rig.service.status().backup_taken_at,
            Some(at(0).with_timezone(&Utc))
        );

        rig.service.restore_previous().unwrap();
        assert_eq!(rig.shown(), original);
        let status = rig.service.status();
        assert_eq!(status.current, None);
        assert!(status.backup_taken_at.is_some(), "the backup stays");

        // Applying again after a restore still leads back to the same original.
        rig.service
            .set_from_file(&rig.photo("c.jpg"), FitMode::Fill, at(2))
            .unwrap();
        assert_eq!(
            rig.service.status().backup_taken_at,
            Some(at(0).with_timezone(&Utc))
        );
        rig.service.restore_previous().unwrap();
        assert_eq!(rig.shown(), original);
    }

    #[test]
    fn restores_from_the_copy_when_the_original_is_gone_or_overwritten() {
        for overwrite in [false, true] {
            let rig = Rig::new();
            let original = PathBuf::from(rig.shown().path);
            let bytes = fs::read(&original).unwrap();
            rig.service
                .set_from_file(&rig.photo("a.jpg"), FitMode::Fill, at(0))
                .unwrap();
            if overwrite {
                fs::write(&original, b"another picture").unwrap();
            } else {
                fs::remove_file(&original).unwrap();
            }

            rig.service.restore_previous().unwrap();

            let shown = rig.shown();
            assert_ne!(shown.path, original.to_string_lossy());
            assert_eq!(fs::read(&shown.path).unwrap(), bytes);
            assert_eq!(shown.style, FitMode::Center.registry_style());
        }
    }

    #[test]
    fn backs_up_the_system_copy_when_the_wallpaper_file_is_gone() {
        let rig = Rig::new();
        let cached = rig.dir.path().join("TranscodedWallpaper");
        fs::rename(rig.shown().path, &cached).unwrap();
        *rig.desktop.cached.borrow_mut() = Some(cached);

        rig.service
            .set_from_file(&rig.photo("a.jpg"), FitMode::Fill, at(0))
            .unwrap();
        rig.service.restore_previous().unwrap();
        assert!(rig.shown().path.ends_with("backup-original.jpg"));
    }

    #[test]
    fn reports_a_backup_whose_file_is_gone() {
        let rig = Rig::new();
        fs::remove_file(rig.shown().path).unwrap();
        rig.service
            .set_from_file(&rig.photo("a.jpg"), FitMode::Fill, at(0))
            .unwrap();
        assert!(matches!(
            rig.service.restore_previous(),
            Err(WallpaperError::BackupMissing)
        ));
        assert!(rig.service.status().current.is_some(), "nothing changed");
    }

    #[test]
    fn restores_a_desktop_without_a_picture() {
        let rig = Rig::new();
        let solid_colour = DesktopState {
            path: String::new(),
            style: RegistryStyle::default(),
        };
        *rig.desktop.state.borrow_mut() = solid_colour.clone();
        rig.service
            .set_from_file(&rig.photo("a.jpg"), FitMode::Fill, at(0))
            .unwrap();
        rig.service.restore_previous().unwrap();
        assert_eq!(rig.shown(), solid_colour);
    }

    #[test]
    fn restore_without_a_backup_is_an_error() {
        let rig = Rig::new();
        let error = rig.service.restore_previous().unwrap_err();
        assert!(
            error.to_string().starts_with("WALLPAPER_NO_BACKUP:"),
            "{error}"
        );
    }

    #[test]
    fn never_backs_up_its_own_wallpaper_as_the_original() {
        let rig = Rig::new();
        rig.service
            .set_from_file(&rig.photo("a.jpg"), FitMode::Fill, at(0))
            .unwrap();
        fs::remove_file(rig.dir.path().join("wallpaper/backup-meta.json")).unwrap();
        rig.service
            .set_from_file(&rig.photo("b.jpg"), FitMode::Fill, at(1))
            .unwrap();
        assert_eq!(rig.service.status().backup_taken_at, None);
    }

    #[test]
    fn a_failed_apply_changes_nothing() {
        let rig = Rig::new();
        rig.desktop.fail_apply.set(true);
        let error = rig
            .service
            .set_from_file(&rig.photo("a.jpg"), FitMode::Fit, at(0))
            .unwrap_err();
        assert!(error.to_string().starts_with("WALLPAPER_APPLY:"), "{error}");
        assert_eq!(rig.stored_files(), 0);
        assert_eq!(rig.service.status().fit, FitMode::Fill);
        assert_eq!(rig.service.status().backup_taken_at, None);
    }

    #[test]
    fn a_bad_photo_changes_nothing() {
        let rig = Rig::new();
        let before = rig.shown();
        let path = rig.dir.path().join("notes.jpg");
        fs::write(&path, b"text").unwrap();
        let error = rig
            .service
            .set_from_file(&path, FitMode::Fill, at(0))
            .unwrap_err();
        assert!(
            error
                .to_string()
                .starts_with("WALLPAPER_UNSUPPORTED_FORMAT:"),
            "{error}"
        );
        assert_eq!(rig.shown(), before);
        assert_eq!(rig.stored_files(), 0);
    }

    #[test]
    fn a_fit_change_reapplies_the_current_photo() {
        let rig = Rig::new();
        rig.service
            .set_from_file(&rig.photo("a.jpg"), FitMode::Fill, at(0))
            .unwrap();
        let path = rig.shown().path;
        rig.service.set_fit_mode(FitMode::Tile).unwrap();
        assert_eq!(rig.shown().path, path);
        assert_eq!(rig.shown().style, FitMode::Tile.registry_style());
        assert_eq!(rig.service.status().fit, FitMode::Tile);
    }

    #[test]
    fn a_fit_change_without_a_current_photo_is_only_saved() {
        let rig = Rig::new();
        let before = rig.shown();
        rig.service.set_fit_mode(FitMode::Span).unwrap();
        assert_eq!(rig.shown(), before);
        assert_eq!(rig.service.status().fit, FitMode::Span);
    }

    #[test]
    fn a_failed_fit_change_is_not_saved() {
        let rig = Rig::new();
        rig.service
            .set_from_file(&rig.photo("a.jpg"), FitMode::Fill, at(0))
            .unwrap();
        rig.desktop.fail_apply.set(true);
        assert!(rig.service.set_fit_mode(FitMode::Fit).is_err());
        assert_eq!(rig.service.status().fit, FitMode::Fill);
    }

    #[test]
    fn a_wallpaper_changed_in_windows_is_not_current_and_is_left_alone() {
        let rig = Rig::new();
        rig.service
            .set_from_file(&rig.photo("a.jpg"), FitMode::Fill, at(0))
            .unwrap();
        let chosen_in_windows = DesktopState {
            path: "/somewhere/else.jpg".to_owned(),
            style: FitMode::Fill.registry_style(),
        };
        *rig.desktop.state.borrow_mut() = chosen_in_windows.clone();

        assert_eq!(rig.service.status().current, None);
        rig.service.set_fit_mode(FitMode::Fit).unwrap();
        assert_eq!(rig.shown(), chosen_in_windows);
    }

    #[test]
    fn undo_to_a_stored_photo_reuses_its_file_and_name() {
        let rig = Rig::new();
        rig.service
            .set_from_file(&rig.photo("a.jpg"), FitMode::Fill, at(0))
            .unwrap();
        let first = rig.service.status().current.unwrap();
        rig.service
            .set_from_file(&rig.photo("b.jpg"), FitMode::Fill, at(1))
            .unwrap();
        let files = rig.stored_files();

        rig.service
            .set_from_file(&first.path, FitMode::Fit, at(2))
            .unwrap();

        let current = rig.service.status().current.unwrap();
        assert_eq!(
            (current.path, current.file_name),
            (first.path, "a.jpg".to_owned())
        );
        assert_eq!(rig.stored_files(), files);
    }

    #[test]
    fn policy_lock_and_unsupported_block_every_change() {
        let rig = Rig::new();
        let photo = rig.photo("a.jpg");
        for (locked, code) in [
            (true, "WALLPAPER_POLICY_LOCKED:"),
            (false, "WALLPAPER_UNSUPPORTED:"),
        ] {
            rig.desktop.locked.set(locked);
            rig.desktop.unsupported.set(!locked);
            for result in [
                rig.service.set_from_file(&photo, FitMode::Fill, at(0)),
                rig.service.set_fit_mode(FitMode::Fit),
                rig.service.restore_previous(),
            ] {
                assert!(result.unwrap_err().to_string().starts_with(code));
            }
        }
        assert_eq!(rig.stored_files(), 0);
    }

    #[test]
    fn the_simulated_desktop_runs_the_whole_flow() {
        let dir = tempfile::tempdir().unwrap();
        let storage = dir.path().join("wallpaper");
        let photo = dir.path().join("a.webp");
        fs::write(&photo, encoded(ImageFormat::WebP, 64, 36)).unwrap();
        let open = || WallpaperService::new(storage.clone(), SimulatedDesktop::new(&storage));

        open().set_from_file(&photo, FitMode::Fill, at(0)).unwrap();
        let current = open().status().current.expect("kept across instances");
        assert_eq!(current.path.extension().unwrap(), "jpg");
        open().restore_previous().unwrap();
        assert_eq!(open().status().current, None);
    }
}
