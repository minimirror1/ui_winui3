//! `acc-elevate.exe`: the only part of ACC that runs as administrator, and only for a moment.
//!
//! It opens the photo upload port in Windows Firewall, opens the 로컬 웹 제어 ports (a fixed
//! allow-listed rule, `--lan-web-firewall v1`) and/or reads one saved Wi-Fi password, then answers
//! over the pipe named in its arguments. See `acc_winperm::elevate`.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use acc_winperm::elevate::{exit, Request};

fn main() {
    let arguments: Vec<String> = std::env::args().skip(1).collect();
    if arguments == ["--version"] {
        println!("acc-elevate {}", env!("CARGO_PKG_VERSION"));
        return;
    }
    let code = match Request::parse(&arguments) {
        Ok(request) => run(&request),
        Err(_) => exit::BAD_ARGUMENTS,
    };
    std::process::exit(code);
}

#[cfg(windows)]
fn run(request: &Request) -> i32 {
    use acc_winperm::elevate::{app_beside, Reply};
    use acc_winperm::platform::windows::{
        allow_in_firewall, allow_lan_web_in_firewall, read_wifi_password, send_reply,
    };
    use acc_winperm::RuleSpec;

    let app = || {
        std::env::current_exe()
            .ok()
            .and_then(|helper| app_beside(&helper))
            .filter(|exe| exe.is_file())
            .ok_or_else(|| "the app is not next to the helper".to_owned())
    };
    let firewall = request
        .task
        .firewall_port
        .map(|port| allow_in_firewall(&RuleSpec { exe: app()?, port }));
    let lan_web = request
        .task
        .lan_web
        .map(|rule| allow_lan_web_in_firewall(&app()?, &rule));
    let reply = Reply {
        firewall,
        password: request.task.wifi_profile.as_deref().map(read_wifi_password),
        lan_web,
    };
    if send_reply(&request.pipe_name(), &reply).is_err() {
        return exit::NO_REPLY;
    }
    let ok = !matches!(reply.firewall, Some(Err(_)))
        && !matches!(reply.password, Some(Err(_)))
        && !matches!(reply.lan_web, Some(Err(_)));
    if ok {
        exit::OK
    } else {
        exit::FAILED
    }
}

/// There is no UAC anywhere else.
#[cfg(not(windows))]
fn run(_: &Request) -> i32 {
    exit::FAILED
}
