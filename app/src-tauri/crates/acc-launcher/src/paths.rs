//! Where the app executable and the app's data directory are.

use std::ffi::OsString;
use std::path::{Path, PathBuf};

/// Overrides the app executable (tests, manual checks).
pub const APP_EXE_ENV: &str = "ACC_LAUNCHER_APP_EXE";

/// Overrides the data directory (tests, manual checks).
pub const DATA_DIR_ENV: &str = "ACC_LAUNCHER_DATA_DIR";

/// `tauri.conf.json` `identifier`: Tauri's `app_local_data_dir()` is `<local data root>/<this>`.
pub const APP_IDENTIFIER: &str = "com.animatronics.controlcenter";

/// `tauri.conf.json` `productName`: display strings only. Not the exe name, and no longer the
/// install folder: the installer keeps the rc builds' name for that (`ACCINSTALLKEY` in
/// `windows/installer.nsi`), and the launcher only uses its own directory.
pub const PRODUCT_NAME: &str = "Animatronics Control Center 2";

/// `ACC_VERSION` or else `tauri.conf.json` `version`, compiled in by `build.rs`: the version of the
/// app installed next to this launcher (both ship in one installer), as the app writes it into
/// `launch-state.json`.
pub const APP_VERSION: &str = env!("ACC_LAUNCHER_APP_VERSION");

/// The app's file name next to the launcher in an installed copy: `tauri.conf.json`
/// `mainBinaryName` (pinned to the Cargo package name) plus the platform's exe suffix.
#[cfg(windows)]
pub const APP_EXE_NAME: &str = "animatronics-control-center.exe";
#[cfg(not(windows))]
pub const APP_EXE_NAME: &str = "animatronics-control-center";

/// What the launcher used to look for (`<productName>.exe` while the productName was still
/// "Animatronics Control Center"; fixed, not renamed with [`PRODUCT_NAME`]). No released installer
/// has used this name, but a copy that does is started rather than "repaired".
#[cfg(windows)]
pub const LEGACY_APP_EXE_NAME: &str = "Animatronics Control Center.exe";
#[cfg(not(windows))]
pub const LEGACY_APP_EXE_NAME: &str = "Animatronics Control Center";

/// The app executable: `override_exe` when set and non-empty; else [`APP_EXE_NAME`] in the
/// launcher's own directory, unless only [`LEGACY_APP_EXE_NAME`] is there (logged). A missing
/// exe still resolves to [`APP_EXE_NAME`], which is what a repair reinstalls.
pub fn app_exe(
    launcher_exe: &Path,
    override_exe: Option<OsString>,
    log: &mut dyn FnMut(&str),
) -> PathBuf {
    if let Some(exe) = override_exe.filter(|v| !v.is_empty()) {
        return PathBuf::from(exe);
    }
    let exe = launcher_exe.with_file_name(APP_EXE_NAME);
    let legacy = launcher_exe.with_file_name(LEGACY_APP_EXE_NAME);
    if !exe.exists() && legacy.is_file() {
        log(&format!("{exe:?} is missing; starting legacy {legacy:?}"));
        return legacy;
    }
    exe
}

/// The app's data directory (what the app gets from `app_local_data_dir()`): [`DATA_DIR_ENV`]
/// when set, else the platform's local data root joined with [`APP_IDENTIFIER`]. `None` when
/// the environment names no root at all. `env` looks a variable up (`std::env::var_os` in the
/// launcher, a map in tests); empty values count as unset.
pub fn data_dir(env: impl Fn(&str) -> Option<OsString>) -> Option<PathBuf> {
    let var = |name: &str| env(name).filter(|v| !v.is_empty()).map(PathBuf::from);
    var(DATA_DIR_ENV).or_else(|| local_data_root(&var).map(|root| root.join(APP_IDENTIFIER)))
}

/// `%LOCALAPPDATA%`, which is what `FOLDERID_LocalAppData` (Tauri's source) resolves to.
#[cfg(windows)]
fn local_data_root(var: &dyn Fn(&str) -> Option<PathBuf>) -> Option<PathBuf> {
    var("LOCALAPPDATA")
}

#[cfg(target_os = "macos")]
fn local_data_root(var: &dyn Fn(&str) -> Option<PathBuf>) -> Option<PathBuf> {
    var("HOME").map(|home| home.join("Library/Application Support"))
}

/// XDG: `$XDG_DATA_HOME` if absolute, else `$HOME/.local/share`.
#[cfg(not(any(windows, target_os = "macos")))]
fn local_data_root(var: &dyn Fn(&str) -> Option<PathBuf>) -> Option<PathBuf> {
    var("XDG_DATA_HOME")
        .filter(|dir| dir.is_absolute())
        .or_else(|| var("HOME").map(|home| home.join(".local/share")))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    fn env(pairs: &[(&str, &str)]) -> impl Fn(&str) -> Option<OsString> {
        let map: HashMap<String, OsString> = pairs
            .iter()
            .map(|(k, v)| (k.to_string(), OsString::from(v)))
            .collect();
        move |name| map.get(name).cloned()
    }

    fn resolve(launcher: &Path, override_exe: Option<OsString>) -> (PathBuf, Vec<String>) {
        let mut lines = Vec::new();
        let exe = app_exe(launcher, override_exe, &mut |l: &str| {
            lines.push(l.to_owned())
        });
        (exe, lines)
    }

    #[test]
    fn app_exe_sits_next_to_the_launcher_unless_overridden() {
        let launcher = Path::new("install").join("acc-launcher.exe");
        let next_to = Path::new("install").join(APP_EXE_NAME);
        assert_eq!(resolve(&launcher, None), (next_to.clone(), vec![]));
        assert_eq!(resolve(&launcher, Some(OsString::new())), (next_to, vec![]));
        assert_eq!(
            resolve(&launcher, Some("other/app".into())),
            (PathBuf::from("other/app"), vec![])
        );
    }

    #[test]
    fn legacy_exe_is_used_only_when_the_primary_is_missing() {
        let dir = tempfile::tempdir().unwrap();
        let launcher = dir.path().join("acc-launcher.exe");
        let (primary, legacy) = (
            dir.path().join(APP_EXE_NAME),
            dir.path().join(LEGACY_APP_EXE_NAME),
        );

        // Neither: the primary name, so the repair path reinstalls the right file.
        assert_eq!(resolve(&launcher, None), (primary.clone(), vec![]));

        std::fs::write(&legacy, b"legacy").unwrap();
        let (exe, lines) = resolve(&launcher, None);
        assert_eq!(exe, legacy);
        assert_eq!(lines.len(), 1);
        assert!(lines[0].contains(LEGACY_APP_EXE_NAME), "{lines:?}");

        std::fs::write(&primary, b"app").unwrap();
        assert_eq!(resolve(&launcher, None), (primary, vec![]));
    }

    /// The rename to "... 2" changes the display name only; the legacy exe keeps its old name.
    #[test]
    fn legacy_exe_name_is_the_old_product_name() {
        assert!(LEGACY_APP_EXE_NAME.starts_with("Animatronics Control Center"));
        assert!(!LEGACY_APP_EXE_NAME.contains(PRODUCT_NAME), "{LEGACY_APP_EXE_NAME}");
    }

    #[test]
    fn override_beats_primary_and_legacy() {
        let dir = tempfile::tempdir().unwrap();
        let launcher = dir.path().join("acc-launcher.exe");
        std::fs::write(dir.path().join(APP_EXE_NAME), b"app").unwrap();
        std::fs::write(dir.path().join(LEGACY_APP_EXE_NAME), b"legacy").unwrap();
        let chosen = dir.path().join("custom-app");
        assert_eq!(
            resolve(&launcher, Some(chosen.clone().into_os_string())),
            (chosen, vec![])
        );
    }

    #[test]
    fn data_dir_override_wins_and_empty_is_unset() {
        assert_eq!(
            data_dir(env(&[
                (DATA_DIR_ENV, "/x/data"),
                ("HOME", "/h"),
                ("LOCALAPPDATA", "/l")
            ])),
            Some(PathBuf::from("/x/data"))
        );
        assert_eq!(data_dir(env(&[(DATA_DIR_ENV, "")])), None);
        assert_eq!(data_dir(env(&[])), None);
    }

    #[cfg(not(any(windows, target_os = "macos")))]
    #[test]
    fn xdg_data_home_then_home_local_share() {
        assert_eq!(
            data_dir(env(&[("XDG_DATA_HOME", "/xdg"), ("HOME", "/h")])),
            Some(Path::new("/xdg").join(APP_IDENTIFIER))
        );
        // A relative XDG_DATA_HOME is invalid per the spec and ignored.
        assert_eq!(
            data_dir(env(&[("XDG_DATA_HOME", "rel"), ("HOME", "/h")])),
            Some(Path::new("/h/.local/share").join(APP_IDENTIFIER))
        );
    }

    #[cfg(windows)]
    #[test]
    fn local_app_data() {
        assert_eq!(
            data_dir(env(&[("LOCALAPPDATA", r"C:\Users\u\AppData\Local")])),
            Some(Path::new(r"C:\Users\u\AppData\Local").join(APP_IDENTIFIER))
        );
    }

    /// The names above are copies of `tauri.conf.json`; fail loudly if it changes.
    #[test]
    fn names_match_tauri_conf() {
        let conf = concat!(env!("CARGO_MANIFEST_DIR"), "/../../tauri.conf.json");
        let conf: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(conf).unwrap()).unwrap();
        assert_eq!(conf["identifier"], APP_IDENTIFIER);
        assert_eq!(conf["productName"], PRODUCT_NAME);
        let conf_version = conf["version"].as_str().unwrap();
        assert_eq!(
            crate::build_version::select(option_env!("ACC_VERSION"), conf_version),
            APP_VERSION
        );
        // `mainBinaryName` names the installed exe; pinned to the Cargo package name so the
        // bundle, the launcher, and earlier installs (which used the package name) agree.
        let main_binary = conf["mainBinaryName"]
            .as_str()
            .expect("mainBinaryName is set");
        assert_eq!(
            format!("{main_binary}{}", std::env::consts::EXE_SUFFIX),
            APP_EXE_NAME
        );
        let cargo = concat!(env!("CARGO_MANIFEST_DIR"), "/../../Cargo.toml");
        let cargo = format!("\n{}", std::fs::read_to_string(cargo).unwrap());
        let package = cargo
            .split("\n[")
            .find(|section| section.starts_with("package]"))
            .expect("[package] section");
        let name = package
            .lines()
            .find_map(|l| l.trim().strip_prefix("name = "))
            .expect("package name");
        assert_eq!(name.trim_matches('"'), main_binary);
    }
}
