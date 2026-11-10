//! Where the app executable and the app's data directory are.

use std::ffi::OsString;
use std::path::{Path, PathBuf};

/// Overrides the app executable (tests, manual checks).
pub const APP_EXE_ENV: &str = "ACC_LAUNCHER_APP_EXE";

/// Overrides the data directory (tests, manual checks).
pub const DATA_DIR_ENV: &str = "ACC_LAUNCHER_DATA_DIR";

/// `tauri.conf.json` `identifier`: Tauri's `app_local_data_dir()` is `<local data root>/<this>`.
pub const APP_IDENTIFIER: &str = "com.animatronics.controlcenter";

/// `tauri.conf.json` `productName`. With no `mainBinaryName` set, the Windows bundle installs the
/// app as `<productName>.exe`.
pub const PRODUCT_NAME: &str = "Animatronics Control Center";

/// `ACC_VERSION` or else `tauri.conf.json` `version`, compiled in by `build.rs`: the version of the
/// app installed next to this launcher (both ship in one installer), as the app writes it into
/// `launch-state.json`.
pub const APP_VERSION: &str = env!("ACC_LAUNCHER_APP_VERSION");

/// The app's file name next to the launcher in an installed copy.
#[cfg(windows)]
pub const APP_EXE_NAME: &str = "Animatronics Control Center.exe";
#[cfg(target_os = "macos")]
pub const APP_EXE_NAME: &str = PRODUCT_NAME;
/// Linux bundles keep the Cargo binary name.
#[cfg(not(any(windows, target_os = "macos")))]
pub const APP_EXE_NAME: &str = "animatronics-control-center";

/// The app executable: `override_exe` when set and non-empty, else [`APP_EXE_NAME`] in the
/// launcher's own directory.
pub fn app_exe(launcher_exe: &Path, override_exe: Option<OsString>) -> PathBuf {
    match override_exe.filter(|v| !v.is_empty()) {
        Some(exe) => PathBuf::from(exe),
        None => launcher_exe.with_file_name(APP_EXE_NAME),
    }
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

    #[test]
    fn app_exe_sits_next_to_the_launcher_unless_overridden() {
        let launcher = Path::new("install").join("acc-launcher.exe");
        assert_eq!(
            app_exe(&launcher, None),
            Path::new("install").join(APP_EXE_NAME)
        );
        assert_eq!(
            app_exe(&launcher, Some(OsString::new())),
            Path::new("install").join(APP_EXE_NAME)
        );
        assert_eq!(
            app_exe(&launcher, Some("other/app".into())),
            PathBuf::from("other/app")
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
        assert!(
            conf.get("mainBinaryName").is_none(),
            "mainBinaryName now names the installed exe; update APP_EXE_NAME"
        );
        #[cfg(windows)]
        assert_eq!(APP_EXE_NAME, format!("{PRODUCT_NAME}.exe"));
    }
}
