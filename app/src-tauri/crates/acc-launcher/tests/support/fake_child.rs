//! TEST-ONLY stand-in for the app, started by `acc-launcher` in `tests/passthrough.rs`.
//! Controlled by environment variables (inherited through the launcher) so that its arguments
//! are exactly what the launcher passed:
//!
//! - `FAKE_CHILD_ARGS_OUT=<file>`: write the received arguments there, one per line
//! - `FAKE_CHILD_SLEEP_MS=<n>`: sleep that long first
//! - `FAKE_CHILD_ABORT=1`: abort (killed by `SIGABRT` on Unix) instead of exiting
//! - `FAKE_CHILD_EXIT_CODE=<n>`: exit with this code (default 0)

use std::time::Duration;

fn main() {
    let var = |name: &str| std::env::var(name).ok();
    if let Some(path) = var("FAKE_CHILD_ARGS_OUT") {
        let args: Vec<String> = std::env::args().skip(1).map(|a| a + "\n").collect();
        std::fs::write(path, args.concat()).expect("write args");
    }
    if let Some(ms) = var("FAKE_CHILD_SLEEP_MS") {
        std::thread::sleep(Duration::from_millis(ms.parse().expect("sleep ms")));
    }
    if var("FAKE_CHILD_ABORT").is_some() {
        std::process::abort();
    }
    let code = var("FAKE_CHILD_EXIT_CODE").map_or(0, |c| c.parse().expect("exit code"));
    std::process::exit(code);
}
