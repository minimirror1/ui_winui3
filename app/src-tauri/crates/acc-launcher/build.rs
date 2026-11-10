//! Compiles the app version from `tauri.conf.json` into the launcher as `ACC_LAUNCHER_APP_VERSION`
//! (`paths::APP_VERSION`). It is the same string the app reports as `package_info().version` and
//! writes into `launch-state.json`, and the launcher ships in the same installer as the app.

use std::path::Path;

fn main() {
    let manifest_dir = std::env::var("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR");
    let conf = Path::new(&manifest_dir).join("../../tauri.conf.json");
    println!("cargo:rerun-if-changed={}", conf.display());

    let text = std::fs::read_to_string(&conf)
        .unwrap_or_else(|e| panic!("cannot read {}: {e}", conf.display()));
    let value: serde_json::Value = serde_json::from_str(&text)
        .unwrap_or_else(|e| panic!("cannot parse {}: {e}", conf.display()));
    let version = value["version"]
        .as_str()
        .expect("tauri.conf.json `version` must be a version string");
    println!("cargo:rustc-env=ACC_LAUNCHER_APP_VERSION={version}");
}
