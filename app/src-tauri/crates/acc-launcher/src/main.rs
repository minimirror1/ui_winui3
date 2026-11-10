// No console window behind the app in release builds; debug builds keep one for `eprintln!`.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    std::process::exit(acc_launcher::run());
}
