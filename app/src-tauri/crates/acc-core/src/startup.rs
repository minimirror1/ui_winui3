//! "Launch at Windows startup" (시작프로그램 등록): one value under
//! `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`, current user only, no admin.
//!
//! The preference lives in [`AppSettings::launch_at_startup`] as a tri-state:
//!
//! * `None` — never decided (a fresh install, or a file from before this setting). The first
//!   launch registers the app ("default ON") and stores `Some(true)` — only once the registry
//!   write succeeded, so a failed write is retried on the next launch.
//! * `Some(true)` — keep the value, and rewrite it when it points somewhere else (the install
//!   folder moved, or a stale entry).
//! * `Some(false)` — the user turned it off: remove the value, and never add it back on our own.
//!
//! The value starts the **launcher** (`acc-launcher.exe` next to the app, the same entry point
//! the Start Menu and Desktop shortcuts use; see `windows/hooks.nsh`), not the app exe, so a
//! login start gets the launcher's recovery, self-test and update swaps. Without a launcher next
//! to it (a portable copy) the app exe itself is registered. Its data is the quoted absolute
//! path and nothing else: an auto start opens the normal window.
//!
//! Task Manager's "사용 안 함" does not delete the Run value; it marks it disabled under
//! `...\Explorer\StartupApproved\Run`. The status reports that ([`StartupStatus::disabled_by_system`]),
//! the user's explicit switch-on clears it, and the launch-time [`reconcile`] leaves it alone.
//!
//! Everything here except [`SystemRunKey`]'s Windows half is plain Rust behind the [`RunKey`]
//! trait, so the rules are unit-tested on any OS with a fake key.

use std::convert::Infallible;
use std::io;
use std::path::{Path, PathBuf};

use crate::settings::{update_and_save, AppSettings, SettingsError, UpdateError};

/// The one Run value this app owns. A fixed name, so a rewrite replaces it and never adds a
/// second entry. `hooks.nsh` deletes the same name on uninstall.
pub const RUN_VALUE_NAME: &str = "AnimatronicsControlCenter";

/// `HKCU\` + this is the per-user Run key.
pub const RUN_KEY_PATH: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";

/// `HKCU\` + this holds Task Manager's enabled/disabled mark for each Run value.
pub const STARTUP_APPROVED_KEY_PATH: &str =
    r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run";

/// The launcher's file name next to the app exe (Tauri's sidecar copy, `hooks.nsh`).
pub const LAUNCHER_FILE_NAME: &str = "acc-launcher.exe";

/// The per-user Run key, reduced to the value this app owns.
pub trait RunKey {
    /// `false` where there is no such key (not Windows): every other method is then unused.
    fn supported(&self) -> bool;
    /// The data of [`RUN_VALUE_NAME`], or `None` when the value does not exist.
    fn get(&self) -> io::Result<Option<String>>;
    /// Creates or replaces [`RUN_VALUE_NAME`] with `command`.
    fn set(&self, command: &str) -> io::Result<()>;
    /// Removes [`RUN_VALUE_NAME`]; a missing value is not an error.
    fn delete(&self) -> io::Result<()>;
    /// Whether Task Manager marked [`RUN_VALUE_NAME`] disabled (`StartupApproved\Run`).
    fn disabled_by_system(&self) -> io::Result<bool>;
    /// Removes Task Manager's mark for [`RUN_VALUE_NAME`]; a missing mark is not an error.
    fn clear_disabled_by_system(&self) -> io::Result<()>;
}

/// What the settings switch shows: the registry as it is, not the stored preference.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct StartupStatus {
    /// There is a Run key to write (Windows).
    pub supported: bool,
    /// The Run value exists.
    pub enabled: bool,
    /// The value exists but Task Manager disabled it, so Windows will not start it.
    pub disabled_by_system: bool,
}

/// Why the registry or the preference could not be changed.
#[derive(Debug, thiserror::Error)]
pub enum StartupError {
    /// Not Windows: there is no Run key.
    #[error("launch at startup is not supported on this platform")]
    Unsupported,
    /// Reading or writing the Run key failed.
    #[error("the startup registry entry could not be changed: {0}")]
    Registry(#[from] io::Error),
    /// The registry was changed back, but the preference could not be saved.
    #[error("{0}")]
    Save(SettingsError),
}

/// What [`reconcile`] does to the Run value.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StartupAction {
    /// The value is already what the preference asks for.
    Keep,
    /// Create the value, or rewrite it to the current path.
    Write,
    /// Remove the value.
    Delete,
}

/// The program the Run value starts: [`LAUNCHER_FILE_NAME`] next to `current_exe` when it is
/// there, else `current_exe` itself.
pub fn startup_target(current_exe: &Path) -> PathBuf {
    let launcher = current_exe.with_file_name(LAUNCHER_FILE_NAME);
    if launcher.is_file() {
        launcher
    } else {
        current_exe.to_path_buf()
    }
}

/// The Run value's data: the quoted absolute path, no arguments.
pub fn command_line(target: &Path) -> String {
    format!("\"{}\"", target.display())
}

/// The rule, without I/O. `current` is the Run value now, `command` the one this build would write.
pub fn decide_startup_action(
    preference: Option<bool>,
    current: Option<&str>,
    command: &str,
) -> StartupAction {
    match preference {
        // Never decided, or on: make sure the value is exactly ours.
        None | Some(true) if current == Some(command) => StartupAction::Keep,
        None | Some(true) => StartupAction::Write,
        Some(false) if current.is_some() => StartupAction::Delete,
        Some(false) => StartupAction::Keep,
    }
}

/// The registry as the switch should show it.
pub fn status(key: &dyn RunKey) -> io::Result<StartupStatus> {
    if !key.supported() {
        return Ok(StartupStatus::default());
    }
    let enabled = key.get()?.is_some();
    Ok(StartupStatus {
        supported: true,
        enabled,
        disabled_by_system: enabled && key.disabled_by_system()?,
    })
}

/// Once per launch: brings the Run value in line with `settings.launch_at_startup` (see the
/// module docs), and turns a never-decided preference into `Some(true)` after the first
/// successful write. Does nothing where the key is not [`RunKey::supported`]. On an error the
/// preference is left as it was, so the next launch tries again.
pub fn reconcile(
    settings: &mut AppSettings,
    path: &Path,
    key: &dyn RunKey,
    command: &str,
) -> Result<StartupAction, StartupError> {
    if !key.supported() {
        return Ok(StartupAction::Keep);
    }
    let current = key.get()?;
    let action = decide_startup_action(settings.launch_at_startup, current.as_deref(), command);
    match action {
        StartupAction::Keep => {}
        StartupAction::Write => key.set(command)?,
        StartupAction::Delete => key.delete()?,
    }
    if settings.launch_at_startup.is_none() {
        save_preference(settings, path, true)?;
    }
    Ok(action)
}

/// The settings switch: writes (or removes) the value first, then stores `Some(enabled)`.
/// Switching on also clears Task Manager's disabled mark — the user asked for it to run.
///
/// If the preference cannot be saved the registry is put back the way it was: otherwise the next
/// launch's [`reconcile`] would undo the choice from the old preference (or, for a choice of
/// off with a never-decided preference, turn it back on).
pub fn apply_user_choice(
    settings: &mut AppSettings,
    path: &Path,
    key: &dyn RunKey,
    enabled: bool,
    command: &str,
) -> Result<(), StartupError> {
    if !key.supported() {
        return Err(StartupError::Unsupported);
    }
    let previous = key.get()?;
    if enabled {
        key.set(command)?;
        // Not fatal: the value is written, and the status will still say Task Manager disabled it.
        if let Err(error) = key.clear_disabled_by_system() {
            tracing::warn!(%error, "startup: Task Manager's disabled mark could not be cleared");
        }
    } else {
        key.delete()?;
    }

    if let Err(error) = save_preference(settings, path, enabled) {
        let restored = match &previous {
            Some(command) => key.set(command),
            None => key.delete(),
        };
        if let Err(restore_error) = restored {
            tracing::warn!(error = %restore_error, "startup: registry could not be put back");
        }
        return Err(error);
    }
    Ok(())
}

fn save_preference(
    settings: &mut AppSettings,
    path: &Path,
    enabled: bool,
) -> Result<(), StartupError> {
    update_and_save(settings, path, |s| {
        s.launch_at_startup = Some(enabled);
        Ok::<_, Infallible>(())
    })
    .map_err(|error| match error {
        UpdateError::Save(error) => StartupError::Save(error),
        UpdateError::Apply(never) => match never {},
    })
}

/// The real Run key on this platform.
#[cfg(windows)]
pub type SystemRunKey = windows::HkcuRunKey;

/// The real Run key on this platform: none here.
#[cfg(not(windows))]
pub type SystemRunKey = UnsupportedRunKey;

/// [`RunKey`] where there is no Run key: [`RunKey::supported`] is `false`, everything else fails.
#[derive(Debug, Default, Clone, Copy)]
pub struct UnsupportedRunKey;

impl RunKey for UnsupportedRunKey {
    fn supported(&self) -> bool {
        false
    }
    fn get(&self) -> io::Result<Option<String>> {
        Err(unsupported())
    }
    fn set(&self, _command: &str) -> io::Result<()> {
        Err(unsupported())
    }
    fn delete(&self) -> io::Result<()> {
        Err(unsupported())
    }
    fn disabled_by_system(&self) -> io::Result<bool> {
        Err(unsupported())
    }
    fn clear_disabled_by_system(&self) -> io::Result<()> {
        Err(unsupported())
    }
}

fn unsupported() -> io::Error {
    io::Error::from(io::ErrorKind::Unsupported)
}

#[cfg(windows)]
mod windows {
    use std::io;

    use winreg::enums::{HKEY_CURRENT_USER, KEY_READ, KEY_SET_VALUE};
    use winreg::RegKey;

    use super::{RunKey, RUN_KEY_PATH, RUN_VALUE_NAME, STARTUP_APPROVED_KEY_PATH};

    /// `HKCU\...\Run` and its `StartupApproved` twin, through `winreg`.
    #[derive(Debug, Default, Clone, Copy)]
    pub struct HkcuRunKey;

    fn hkcu() -> RegKey {
        RegKey::predef(HKEY_CURRENT_USER)
    }

    /// A missing key or value reads as `None` / is already deleted.
    fn absent_is_ok<T>(result: io::Result<T>) -> io::Result<Option<T>> {
        match result {
            Ok(value) => Ok(Some(value)),
            Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
            Err(error) => Err(error),
        }
    }

    impl RunKey for HkcuRunKey {
        fn supported(&self) -> bool {
            true
        }

        fn get(&self) -> io::Result<Option<String>> {
            let Some(key) = absent_is_ok(hkcu().open_subkey(RUN_KEY_PATH))? else {
                return Ok(None);
            };
            absent_is_ok(key.get_value::<String, _>(RUN_VALUE_NAME))
        }

        fn set(&self, command: &str) -> io::Result<()> {
            let (key, _) = hkcu().create_subkey(RUN_KEY_PATH)?;
            key.set_value(RUN_VALUE_NAME, &command.to_owned())
        }

        fn delete(&self) -> io::Result<()> {
            let opened = hkcu().open_subkey_with_flags(RUN_KEY_PATH, KEY_READ | KEY_SET_VALUE);
            let Some(key) = absent_is_ok(opened)? else {
                return Ok(());
            };
            absent_is_ok(key.delete_value(RUN_VALUE_NAME)).map(|_| ())
        }

        /// The value is REG_BINARY; an odd first byte (`03`, Task Manager's "사용 안 함") means
        /// disabled, an even one (`02`, `06`) enabled.
        fn disabled_by_system(&self) -> io::Result<bool> {
            let Some(key) = absent_is_ok(hkcu().open_subkey(STARTUP_APPROVED_KEY_PATH))? else {
                return Ok(false);
            };
            let value = absent_is_ok(key.get_raw_value(RUN_VALUE_NAME))?;
            Ok(value.is_some_and(|value| value.bytes.first().is_some_and(|byte| byte & 1 == 1)))
        }

        fn clear_disabled_by_system(&self) -> io::Result<()> {
            let opened =
                hkcu().open_subkey_with_flags(STARTUP_APPROVED_KEY_PATH, KEY_READ | KEY_SET_VALUE);
            let Some(key) = absent_is_ok(opened)? else {
                return Ok(());
            };
            absent_is_ok(key.delete_value(RUN_VALUE_NAME)).map(|_| ())
        }
    }
}

#[cfg(test)]
mod tests {
    use std::cell::RefCell;
    use std::fs;

    use super::*;

    /// An in-memory Run key: the value, Task Manager's mark, and an optional write failure.
    #[derive(Default)]
    struct FakeRunKey {
        value: RefCell<Option<String>>,
        disabled: RefCell<bool>,
        fail_writes: bool,
        writes: RefCell<u32>,
    }

    impl FakeRunKey {
        fn with_value(command: &str) -> Self {
            Self {
                value: RefCell::new(Some(command.to_owned())),
                ..Self::default()
            }
        }
        fn failing() -> Self {
            Self {
                fail_writes: true,
                ..Self::default()
            }
        }
        fn value(&self) -> Option<String> {
            self.value.borrow().clone()
        }
        fn write(&self) -> io::Result<()> {
            *self.writes.borrow_mut() += 1;
            if self.fail_writes {
                Err(io::Error::from(io::ErrorKind::PermissionDenied))
            } else {
                Ok(())
            }
        }
    }

    impl RunKey for FakeRunKey {
        fn supported(&self) -> bool {
            true
        }
        fn get(&self) -> io::Result<Option<String>> {
            Ok(self.value())
        }
        fn set(&self, command: &str) -> io::Result<()> {
            self.write()?;
            *self.value.borrow_mut() = Some(command.to_owned());
            Ok(())
        }
        fn delete(&self) -> io::Result<()> {
            self.write()?;
            *self.value.borrow_mut() = None;
            Ok(())
        }
        fn disabled_by_system(&self) -> io::Result<bool> {
            Ok(*self.disabled.borrow())
        }
        fn clear_disabled_by_system(&self) -> io::Result<()> {
            self.write()?;
            *self.disabled.borrow_mut() = false;
            Ok(())
        }
    }

    const COMMAND: &str = "\"C:\\ACC\\acc-launcher.exe\"";

    fn settings_with(preference: Option<bool>) -> AppSettings {
        AppSettings {
            launch_at_startup: preference,
            ..AppSettings::default()
        }
    }

    /// A path whose parent is a regular file, so every save fails.
    fn unwritable_path(directory: &tempfile::TempDir) -> PathBuf {
        let blocker = directory.path().join("blocker");
        fs::write(&blocker, b"not a directory").expect("a blocker file");
        blocker.join("app-settings.json")
    }

    #[test]
    fn the_first_run_enables_once_and_stores_the_choice() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("app-settings.json");
        let key = FakeRunKey::default();
        let mut settings = settings_with(None);

        let action = reconcile(&mut settings, &path, &key, COMMAND).unwrap();

        assert_eq!(action, StartupAction::Write);
        assert_eq!(key.value().as_deref(), Some(COMMAND));
        assert_eq!(settings.launch_at_startup, Some(true));
        assert_eq!(AppSettings::load(&path).launch_at_startup, Some(true));

        // The next launch finds it in place and writes nothing.
        assert_eq!(reconcile(&mut settings, &path, &key, COMMAND).unwrap(), StartupAction::Keep);
        assert_eq!(*key.writes.borrow(), 1);
    }

    #[test]
    fn a_failed_first_write_leaves_the_preference_undecided_for_a_retry() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("app-settings.json");
        let key = FakeRunKey::failing();
        let mut settings = settings_with(None);

        let error = reconcile(&mut settings, &path, &key, COMMAND).unwrap_err();

        assert!(matches!(error, StartupError::Registry(_)), "{error:?}");
        assert_eq!(settings.launch_at_startup, None);
        assert!(!path.exists(), "nothing is saved after a failed write");
    }

    #[test]
    fn a_user_who_turned_it_off_is_never_re_enabled() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("app-settings.json");
        let key = FakeRunKey::default();
        let mut settings = settings_with(Some(false));

        for _ in 0..3 {
            assert_eq!(reconcile(&mut settings, &path, &key, COMMAND).unwrap(), StartupAction::Keep);
        }
        assert_eq!(key.value(), None);
        assert_eq!(settings.launch_at_startup, Some(false));
        assert_eq!(*key.writes.borrow(), 0);
    }

    #[test]
    fn off_removes_a_value_left_behind() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("app-settings.json");
        let key = FakeRunKey::with_value(COMMAND);
        let mut settings = settings_with(Some(false));

        assert_eq!(reconcile(&mut settings, &path, &key, COMMAND).unwrap(), StartupAction::Delete);
        assert_eq!(key.value(), None);
    }

    #[test]
    fn a_stale_path_is_healed_in_place() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("app-settings.json");
        let key = FakeRunKey::with_value("\"D:\\Old\\acc-launcher.exe\"");
        let mut settings = settings_with(Some(true));

        assert_eq!(reconcile(&mut settings, &path, &key, COMMAND).unwrap(), StartupAction::Write);
        assert_eq!(key.value().as_deref(), Some(COMMAND));
        assert!(!path.exists(), "an already-decided preference is not re-saved");
    }

    #[test]
    fn reconcile_leaves_task_managers_mark_alone() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("app-settings.json");
        let key = FakeRunKey::default();
        *key.disabled.borrow_mut() = true;
        let mut settings = settings_with(None);

        reconcile(&mut settings, &path, &key, COMMAND).unwrap();

        assert!(*key.disabled.borrow());
    }

    #[test]
    fn the_decision_table() {
        use StartupAction::{Delete, Keep, Write};
        let other = "\"D:\\Old\\acc-launcher.exe\"";
        for (preference, current, expected) in [
            (None, None, Write),
            (None, Some(COMMAND), Keep),
            (None, Some(other), Write),
            (Some(true), None, Write),
            (Some(true), Some(COMMAND), Keep),
            (Some(true), Some(other), Write),
            (Some(false), None, Keep),
            (Some(false), Some(COMMAND), Delete),
            (Some(false), Some(other), Delete),
        ] {
            assert_eq!(
                decide_startup_action(preference, current, COMMAND),
                expected,
                "{preference:?} / {current:?}"
            );
        }
    }

    #[test]
    fn switching_on_writes_stores_and_clears_task_managers_mark() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("app-settings.json");
        let key = FakeRunKey::default();
        *key.disabled.borrow_mut() = true;
        let mut settings = settings_with(Some(false));

        apply_user_choice(&mut settings, &path, &key, true, COMMAND).unwrap();

        assert_eq!(key.value().as_deref(), Some(COMMAND));
        assert!(!*key.disabled.borrow());
        assert_eq!(AppSettings::load(&path).launch_at_startup, Some(true));
        assert_eq!(
            status(&key).unwrap(),
            StartupStatus { supported: true, enabled: true, disabled_by_system: false }
        );
    }

    #[test]
    fn switching_on_twice_keeps_a_single_value() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("app-settings.json");
        let key = FakeRunKey::with_value("\"D:\\Old\\acc-launcher.exe\"");
        let mut settings = settings_with(Some(true));

        apply_user_choice(&mut settings, &path, &key, true, COMMAND).unwrap();
        apply_user_choice(&mut settings, &path, &key, true, COMMAND).unwrap();

        assert_eq!(key.value().as_deref(), Some(COMMAND));
    }

    #[test]
    fn switching_off_removes_and_stores_false() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("app-settings.json");
        let key = FakeRunKey::with_value(COMMAND);
        let mut settings = settings_with(Some(true));

        apply_user_choice(&mut settings, &path, &key, false, COMMAND).unwrap();

        assert_eq!(key.value(), None);
        assert_eq!(AppSettings::load(&path).launch_at_startup, Some(false));
        // ...and the next launch does not bring it back.
        reconcile(&mut settings, &path, &key, COMMAND).unwrap();
        assert_eq!(key.value(), None);
    }

    #[test]
    fn a_failed_registry_write_changes_nothing() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("app-settings.json");
        let key = FakeRunKey::failing();
        let mut settings = settings_with(Some(false));

        let error = apply_user_choice(&mut settings, &path, &key, true, COMMAND).unwrap_err();

        assert!(matches!(error, StartupError::Registry(_)), "{error:?}");
        assert_eq!(settings.launch_at_startup, Some(false));
        assert!(!path.exists());
    }

    #[test]
    fn a_failed_save_puts_the_registry_back() {
        let directory = tempfile::tempdir().unwrap();
        let path = unwritable_path(&directory);

        // Off with an undecided preference: without the rollback the next launch would re-enable.
        let key = FakeRunKey::with_value(COMMAND);
        let mut settings = settings_with(None);
        let error = apply_user_choice(&mut settings, &path, &key, false, COMMAND).unwrap_err();
        assert!(matches!(error, StartupError::Save(_)), "{error:?}");
        assert_eq!(key.value().as_deref(), Some(COMMAND));
        assert_eq!(settings.launch_at_startup, None);

        let key = FakeRunKey::default();
        let mut settings = settings_with(Some(false));
        assert!(apply_user_choice(&mut settings, &path, &key, true, COMMAND).is_err());
        assert_eq!(key.value(), None);
        assert_eq!(settings.launch_at_startup, Some(false));
    }

    #[test]
    fn status_reports_task_managers_mark_only_for_an_existing_value() {
        let key = FakeRunKey::with_value(COMMAND);
        *key.disabled.borrow_mut() = true;
        assert_eq!(
            status(&key).unwrap(),
            StartupStatus { supported: true, enabled: true, disabled_by_system: true }
        );

        let key = FakeRunKey::default();
        *key.disabled.borrow_mut() = true;
        assert_eq!(
            status(&key).unwrap(),
            StartupStatus { supported: true, enabled: false, disabled_by_system: false }
        );
    }

    #[test]
    fn without_a_run_key_nothing_is_touched_or_stored() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("app-settings.json");
        let mut settings = settings_with(None);

        assert_eq!(status(&UnsupportedRunKey).unwrap(), StartupStatus::default());
        assert_eq!(
            reconcile(&mut settings, &path, &UnsupportedRunKey, COMMAND).unwrap(),
            StartupAction::Keep
        );
        assert!(matches!(
            apply_user_choice(&mut settings, &path, &UnsupportedRunKey, true, COMMAND),
            Err(StartupError::Unsupported)
        ));
        assert_eq!(settings.launch_at_startup, None);
        assert!(!path.exists());
    }

    #[test]
    fn the_launcher_next_to_the_app_is_preferred() {
        let directory = tempfile::tempdir().unwrap();
        let app = directory.path().join("Animatronics Control Center.exe");
        fs::write(&app, b"app").unwrap();

        assert_eq!(startup_target(&app), app, "no launcher: the app itself");

        let launcher = directory.path().join(LAUNCHER_FILE_NAME);
        fs::write(&launcher, b"launcher").unwrap();
        assert_eq!(startup_target(&app), launcher);
    }

    #[test]
    fn the_command_line_is_the_quoted_path_only() {
        let target = Path::new("dir with space").join(LAUNCHER_FILE_NAME);
        let command = command_line(&target);

        assert_eq!(command, format!("\"{}\"", target.display()));
        assert!(command.starts_with('"') && command.ends_with('"'));
        assert_eq!(command.matches('"').count(), 2, "no arguments after the path");
    }
}
