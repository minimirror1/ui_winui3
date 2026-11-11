//! TEST-ONLY stand-in for the app, started by `acc-launcher` in `tests/`. Controlled by
//! environment variables (inherited through the launcher), or by the same knobs as arguments
//! `--fake-child-<knob>=<value>` (`--fake-child-plan=exit:3` for `FAKE_CHILD_PLAN`), which win
//! and are left out of the arguments it reports:
//!
//! - `FAKE_CHILD_ARGS_OUT=<file>`: write the received arguments there, one per line
//! - `FAKE_CHILD_RUNS=<file>`: append one line per run (the arguments, space-separated); the number
//!   of lines already there is this run's index into the plan
//! - `FAKE_CHILD_DATA_DIR=<dir>` and `FAKE_CHILD_VERSION=<v>`: behave like the app and record the
//!   start in `<dir>/launch-state.json` through `acc_update::session` (unset: like an app that
//!   dies before `setup`)
//! - `FAKE_CHILD_ROUTE_OUT=<file>`: append one line per run, `handoff` or `direct`: what the app's
//!   updater would do with a downloaded update (`acc_update::handoff::install_route` over the
//!   inherited `ACC_LAUNCHED_BY` and the supervisor lock in the data dir)
//! - `FAKE_CHILD_SLEEP_MS=<n>`: sleep that long first
//! - `FAKE_CHILD_PLAN=<step>,<step>,...`: what run N does (the last step repeats; default `exit:0`):
//!   - `exit:<n>`: exit with that code
//!   - `abort`: abort (killed by `SIGABRT` on Unix)
//!   - `panic`: record a panic like the app's panic hook, exit 101
//!   - `hang`: sleep 30 s, then exit 0
//!   - `beat-hang`: touch `<data dir>/heartbeat` once, then `hang`
//!   - `healthy-` prefix: first record the launch as healthy (frontend ready and 60 s alive)
//!   - `stage-` prefix: first copy every file in `FAKE_CHILD_STAGE_FROM=<dir>` into
//!     `<data dir>/updates/`, like the app staging an update before it exits 75

use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::PathBuf;
use std::time::{Duration, SystemTime};

use acc_update::handoff::{install_route, InstallRoute, LAUNCHED_BY_ENV, UPDATES_DIR};
use acc_update::launch_state::{HEARTBEAT_FILE, LAUNCH_STATE_FILE};
use acc_update::session::{LaunchSession, HEALTHY_AFTER};

const KNOB_ARG_PREFIX: &str = "--fake-child-";

fn main() {
    let (knobs, args): (Vec<String>, Vec<String>) = std::env::args()
        .skip(1)
        .partition(|a| a.starts_with(KNOB_ARG_PREFIX));
    let var = |name: &str| {
        let as_arg = format!(
            "{KNOB_ARG_PREFIX}{}=",
            name["FAKE_CHILD_".len()..].to_lowercase().replace('_', "-")
        );
        knobs
            .iter()
            .find_map(|k| k.strip_prefix(&as_arg).map(str::to_owned))
            .or_else(|| std::env::var(name).ok())
    };
    if let Some(path) = var("FAKE_CHILD_ARGS_OUT") {
        let lines: Vec<String> = args.iter().map(|a| format!("{a}\n")).collect();
        fs::write(path, lines.concat()).expect("write args");
    }
    let mut run = 0;
    if let Some(path) = var("FAKE_CHILD_RUNS") {
        run = fs::read_to_string(&path).map_or(0, |runs| runs.lines().count());
        let mut file = OpenOptions::new()
            .create(true)
            .append(true)
            .open(&path)
            .expect("open runs");
        writeln!(file, "{}", args.join(" ")).expect("write runs");
    }

    let data_dir = var("FAKE_CHILD_DATA_DIR").map(PathBuf::from);
    let mut session = data_dir.as_ref().map(|dir| {
        let version = var("FAKE_CHILD_VERSION").expect("FAKE_CHILD_VERSION");
        LaunchSession::begin(
            dir.join(LAUNCH_STATE_FILE),
            &version,
            SystemTime::now().into(),
        )
    });

    if let Some(path) = var("FAKE_CHILD_ROUTE_OUT") {
        let dir = data_dir
            .as_ref()
            .expect("route out needs FAKE_CHILD_DATA_DIR");
        let launched_by = std::env::var(LAUNCHED_BY_ENV).ok();
        let route = match install_route(launched_by.as_deref(), dir) {
            InstallRoute::Handoff => "handoff",
            InstallRoute::Direct => "direct",
        };
        let mut file = OpenOptions::new()
            .create(true)
            .append(true)
            .open(&path)
            .expect("open route out");
        writeln!(file, "{route}").expect("write route");
    }

    if let Some(ms) = var("FAKE_CHILD_SLEEP_MS") {
        std::thread::sleep(Duration::from_millis(ms.parse().expect("sleep ms")));
    }

    let plan = var("FAKE_CHILD_PLAN").unwrap_or_else(|| "exit:0".into());
    let steps: Vec<&str> = plan.split(',').collect();
    let mut step = steps[run.min(steps.len() - 1)];
    if let Some(rest) = step.strip_prefix("stage-") {
        let from = var("FAKE_CHILD_STAGE_FROM").expect("stage- needs FAKE_CHILD_STAGE_FROM");
        let to = data_dir
            .as_ref()
            .expect("stage- needs FAKE_CHILD_DATA_DIR")
            .join(UPDATES_DIR);
        fs::create_dir_all(&to).expect("create updates dir");
        for file in fs::read_dir(from).expect("read stage dir") {
            let file = file.expect("stage dir entry");
            fs::copy(file.path(), to.join(file.file_name())).expect("stage file");
        }
        step = rest;
    }
    if let Some(rest) = step.strip_prefix("healthy-") {
        let session = session
            .as_mut()
            .expect("healthy- needs FAKE_CHILD_DATA_DIR");
        session.frontend_ready();
        assert!(session.tick(HEALTHY_AFTER));
        step = rest;
    }

    match step {
        "abort" => std::process::abort(),
        "panic" => {
            let session = session.as_mut().expect("panic needs FAKE_CHILD_DATA_DIR");
            session.record_panic("fake panic");
            std::process::exit(101);
        }
        "hang" | "beat-hang" => {
            if step == "beat-hang" {
                let dir = data_dir.expect("beat-hang needs FAKE_CHILD_DATA_DIR");
                fs::write(dir.join(HEARTBEAT_FILE), b"beat").expect("write heartbeat");
            }
            std::thread::sleep(Duration::from_secs(30));
            std::process::exit(0);
        }
        _ => {
            let code = step.strip_prefix("exit:").expect("unknown plan step");
            std::process::exit(code.parse().expect("exit code"));
        }
    }
}
