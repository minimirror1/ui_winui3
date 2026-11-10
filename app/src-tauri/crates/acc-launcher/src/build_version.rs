//! Which version `build.rs` compiles in as `ACC_LAUNCHER_APP_VERSION`. Shared with `build.rs` by
//! `#[path]` so the choice is unit-tested.

/// Set by `release.yml` to the tag's version (e.g. `1.1.20-rc.1`), which it gives the app through a
/// `tauri build --config` override instead of editing `tauri.conf.json`.
pub const VERSION_ENV: &str = "ACC_VERSION";

/// `ACC_VERSION` when set and not blank, else `tauri.conf.json`'s `version`: whatever the app in
/// the same build reports as its version.
pub fn select(env: Option<&str>, conf_version: &str) -> String {
    env.map(str::trim)
        .filter(|v| !v.is_empty())
        .unwrap_or(conf_version)
        .to_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn acc_version_wins_unless_blank() {
        assert_eq!(VERSION_ENV, "ACC_VERSION", "the name release.yml exports");
        assert_eq!(select(Some("1.1.20-rc.1"), "1.1.20"), "1.1.20-rc.1");
        assert_eq!(select(Some(" 1.1.21 "), "1.1.20"), "1.1.21");
        assert_eq!(select(Some(""), "1.1.20"), "1.1.20");
        assert_eq!(select(Some("  "), "1.1.20"), "1.1.20");
        assert_eq!(select(None, "1.1.20"), "1.1.20");
    }
}
