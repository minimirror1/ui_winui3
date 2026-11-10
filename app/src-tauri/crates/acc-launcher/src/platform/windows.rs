use std::ffi::c_void;
use std::io;
use std::mem::{size_of, zeroed};
use std::os::windows::io::AsRawHandle;
use std::process::Child;
use std::ptr::{null, null_mut};

use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
use windows_sys::Win32::System::JobObjects::{
    AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
    SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
    JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    MessageBoxW, MB_ICONERROR, MB_OK, MB_SETFOREGROUND, MB_TOPMOST,
};

/// An anonymous job object with `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`. Its only handle is this
/// one, so the job closes, and every process in it is killed, when this is dropped or when the
/// launcher process ends in any way (including being killed).
pub struct Containment(HANDLE);

impl Drop for Containment {
    fn drop(&mut self) {
        // SAFETY: `self.0` is a job handle this value owns and nothing else closes.
        unsafe { CloseHandle(self.0) };
    }
}

/// Puts `child` (and the processes it starts from now on) in a kill-on-close job. The child is
/// already running, so anything it started before this call stays outside the job.
pub fn contain(child: &Child) -> io::Result<Containment> {
    // SAFETY: null attributes and name are allowed: default security, unnamed job.
    let job = unsafe { CreateJobObjectW(null(), null()) };
    if job.is_null() {
        return Err(io::Error::last_os_error());
    }
    let job = Containment(job);

    // SAFETY: a plain C struct of integers, for which all-zero is valid ("no limits").
    let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = unsafe { zeroed() };
    info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    // SAFETY: `info` is the struct `JobObjectExtendedLimitInformation` expects, with its size.
    let ok = unsafe {
        SetInformationJobObject(
            job.0,
            JobObjectExtendedLimitInformation,
            &info as *const JOBOBJECT_EXTENDED_LIMIT_INFORMATION as *const c_void,
            size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
        )
    };
    if ok == 0 {
        return Err(io::Error::last_os_error());
    }

    // SAFETY: both handles are open for the duration of the call (`child` is borrowed).
    if unsafe { AssignProcessToJobObject(job.0, child.as_raw_handle()) } == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(job)
}

/// A blocking error box: the launcher has no console in release builds, and the operator has to see
/// why the app did not come up.
pub fn alert(text: &str) {
    let wide = |s: &str| s.encode_utf16().chain(Some(0)).collect::<Vec<u16>>();
    let (text, caption) = (wide(text), wide(crate::paths::PRODUCT_NAME));
    // SAFETY: both strings are NUL-terminated UTF-16 that outlive the call; no owner window.
    unsafe {
        MessageBoxW(
            null_mut(),
            text.as_ptr(),
            caption.as_ptr(),
            MB_OK | MB_ICONERROR | MB_SETFOREGROUND | MB_TOPMOST,
        )
    };
}
