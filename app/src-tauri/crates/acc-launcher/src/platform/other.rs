use std::io;
use std::process::Child;

/// Nothing to hold: off Windows the app is a plain child process.
pub struct Containment;

pub fn contain(_child: &Child) -> io::Result<Containment> {
    Ok(Containment)
}

pub fn alert(text: &str) {
    use std::io::Write;
    let _ = writeln!(std::io::stderr(), "acc-launcher: {text}");
}

pub fn check_job_object() -> io::Result<()> {
    Ok(())
}
