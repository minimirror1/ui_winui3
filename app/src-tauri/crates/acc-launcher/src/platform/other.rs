use std::io;
use std::process::Child;

/// Nothing to hold: off Windows the app is a plain child process.
pub struct Containment;

pub fn contain(_child: &Child) -> io::Result<Containment> {
    Ok(Containment)
}
