//! Guard for audit B6: no Tauri command that runs on the main thread may call the blocking
//! [`acc_core::time_sync::NetworkTimeService::synchronize`] (up to 3 servers × 3 s UDP timeouts
//! plus DNS), or the whole window freezes while the PC is offline.
//!
//! In Tauri 2 a plain `#[tauri::command] fn` runs on the main thread; `#[tauri::command(async)]`
//! or an `async fn` runs on the async runtime instead. The app crate cannot be built on a host
//! without the GUI system libraries, so this reads its sources as text from here, like
//! `acc-backend/tests/no_auto_operating_hours_send.rs` does.

use std::fs;
use std::path::{Path, PathBuf};

/// `app/src-tauri`, the Cargo workspace root.
fn tauri_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .ancestors()
        .nth(2)
        .expect("acc-core sits at src-tauri/crates/acc-core")
        .to_path_buf()
}

fn rust_files(dir: &Path, out: &mut Vec<PathBuf>) {
    for entry in fs::read_dir(dir).expect("readable source dir").flatten() {
        let path = entry.path();
        if path.is_dir() {
            rust_files(&path, out);
        } else if path.extension().is_some_and(|extension| extension == "rs") {
            out.push(path);
        }
    }
}

/// Names of the main-thread commands in `text` that call `.synchronize()`. A command runs from
/// its `#[tauri::command…]` attribute to the next one (or the file's `#[cfg(test)]` module); `//`
/// comment lines are ignored.
fn blocking_sync_commands(text: &str) -> Vec<String> {
    let code: String = text
        .lines()
        .filter(|line| !line.trim_start().starts_with("//"))
        .map(|line| format!("{line}\n"))
        .collect();
    let code = code.split("#[cfg(test)]").next().unwrap_or("");

    code.split("#[tauri::command")
        .skip(1)
        .filter(|item| {
            let main_thread = item.starts_with(']');
            let is_async = item
                .split_once("fn ")
                .is_some_and(|(head, _)| head.contains("async"));
            main_thread && !is_async && item.contains(".synchronize()")
        })
        .map(|item| {
            let after_fn = item.split_once("fn ").map_or("", |(_, rest)| rest);
            after_fn
                .split(|c: char| !(c.is_alphanumeric() || c == '_'))
                .next()
                .unwrap_or("")
                .to_owned()
        })
        .collect()
}

#[test]
fn no_main_thread_command_runs_the_blocking_sntp_sync() {
    let src = tauri_dir().join("src");
    let mut files = Vec::new();
    rust_files(&src, &mut files);
    assert!(
        files.iter().any(|path| path.ends_with("commands/settings.rs")),
        "src/commands/settings.rs was not found — did the source layout move?"
    );

    let offenders: Vec<String> = files
        .iter()
        .flat_map(|path| {
            let text = fs::read_to_string(path).expect("readable source file");
            blocking_sync_commands(&text)
                .into_iter()
                .map(move |name| format!("{}: {name}", path.display()))
        })
        .collect();

    assert_eq!(
        offenders,
        Vec::<String>::new(),
        "these commands run blocking SNTP on the Tauri main thread; use \
         #[tauri::command(async)] or spawn_blocking"
    );
}

/// The scan itself: it flags the pre-fix shape and accepts the off-main-thread forms.
#[test]
fn the_scan_tells_main_thread_commands_from_async_ones() {
    let blocking = "#[tauri::command]\npub fn time_sync_now(app: AppHandle, state: State<AppState>) \
                    -> Dto {\n    state.time.synchronize();\n}\n";
    assert_eq!(blocking_sync_commands(blocking), ["time_sync_now"]);

    for fine in [
        "#[tauri::command(async)]\npub fn a(s: State<AppState>) -> Dto { s.time.synchronize(); }\n",
        "#[tauri::command]\npub async fn b(app: AppHandle) -> Dto { x.synchronize(); }\n",
        "#[tauri::command]\npub fn c(s: State<AppState>) -> Dto { s.time.status() }\n",
        "#[tauri::command]\n// state.time.synchronize();\npub fn d() {}\n",
        "#[tauri::command]\npub fn e() {}\n#[cfg(test)]\nmod tests { fn t() { s.synchronize(); } }\n",
    ] {
        assert_eq!(blocking_sync_commands(fine), Vec::<String>::new(), "{fine}");
    }
}
