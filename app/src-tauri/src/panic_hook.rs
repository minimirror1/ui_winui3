//! `std::panic::set_hook` — `docs/architecture.md` §6.2 item 4 (전역 안전망, Rust 절반).
//!
//! WinUI had no equivalent: an unhandled exception on the UI thread tore the process down
//! before `App.xaml.cs` could write anything out, so field reports had no context at all. This
//! hook is installed at the very top of `lib.rs::run()`, before `tauri::Builder::default()`, so
//! it covers panics during builder/plugin construction and `.setup()`, not just panics inside a
//! running command — the same "as early as possible" placement `logging::init` already uses one
//! level down.
//!
//! `logging::init` (Phase 11) only installs the global `tracing` subscriber inside `.setup()`,
//! which runs *after* this hook. A panic before that point would make `tracing::error!` a no-op
//! (dropped by the default no-op dispatcher) with nothing else to show it happened. Rather than
//! installing the hook twice (once now, once after `logging::init`), the hook writes to both
//! sinks every time: `eprintln`-equivalent stderr output, which is never silent, and
//! `tracing::error!`, which starts reaching the rolling log file the moment `logging::init` runs.
//! The two outputs are deliberately redundant for panics after that point.

use std::io::Write as _;
use std::panic::PanicHookInfo;

/// Installs the process-wide panic hook. Call once, before anything that could panic.
///
/// Never panics itself: formatting only touches the `PanicHookInfo` and plain `&str`/`String`
/// values, and the stderr write uses `let _ =` instead of `eprintln!`/`writeln!`'s panicking
/// failure path, so a broken stderr pipe cannot turn one panic into a double panic (which would
/// abort the process instead of letting the original unwind/abort proceed normally).
///
/// It also tells `launch::record_panic` so a panic before the launch is healthy counts toward the
/// crash-loop safe mode; that call never panics (the hook must not).
///
/// Does not chain a previous hook: `run()` calls this once, first, before any other code has had
/// a chance to install one, so there is nothing to chain to. The default hook's own behavior
/// (print message + location to stderr) is already subsumed by the stderr write below.
pub fn install() {
    std::panic::set_hook(Box::new(|info| {
        let message = format_panic(info);
        let _ = writeln!(std::io::stderr(), "{message}");
        tracing::error!(target: "panic", "{message}");
        // First line only (location + message): it is what the recovery page shows, and the
        // backtrace below it has no business in `launch-state.json`.
        crate::launch::record_panic(message.lines().next().unwrap_or_default());
    }));
}

/// Renders one panic into a single multi-line string: location, payload message, and a
/// backtrace. `Backtrace::capture()` (not `force_capture()`) honors `RUST_BACKTRACE`/
/// `RUST_LIB_BACKTRACE` the same way the default panic hook does, so a backtrace is only
/// actually collected when the user already asked for one.
fn format_panic(info: &PanicHookInfo<'_>) -> String {
    let payload = info.payload();
    let message = payload
        .downcast_ref::<&str>()
        .map(|s| s.to_string())
        .or_else(|| payload.downcast_ref::<String>().cloned())
        .unwrap_or_else(|| "<non-string panic payload>".to_string());

    let location = info
        .location()
        .map(|l| format!("{}:{}:{}", l.file(), l.line(), l.column()))
        .unwrap_or_else(|| "<unknown location>".to_string());

    let backtrace = std::backtrace::Backtrace::capture();

    format!("panic at {location}: {message}\n{backtrace}")
}

#[cfg(test)]
mod tests {
    use std::sync::Mutex;

    use super::*;

    /// `PanicHookInfo` has no public constructor, so the only way to exercise `format_panic` is
    /// to actually panic under a hook that captures its formatted output, then recover with
    /// `catch_unwind`. The previous hook is restored afterward so this test cannot affect any
    /// other test's panic output.
    #[test]
    fn format_panic_includes_location_and_message() {
        static CAPTURED: Mutex<Option<String>> = Mutex::new(None);

        let previous = std::panic::take_hook();
        std::panic::set_hook(Box::new(|info| {
            *CAPTURED.lock().unwrap() = Some(format_panic(info));
        }));

        let result = std::panic::catch_unwind(|| {
            panic!("boom");
        });

        std::panic::set_hook(previous);

        assert!(result.is_err());
        let captured = CAPTURED.lock().unwrap().take().expect("hook did not run");
        assert!(captured.contains("boom"), "{captured}");
        assert!(captured.contains("panic_hook.rs"), "{captured}");
    }
}
