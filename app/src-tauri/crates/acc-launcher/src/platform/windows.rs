use std::ffi::c_void;
use std::io;
use std::mem::{size_of, zeroed};
use std::os::windows::io::AsRawHandle;
use std::process::Child;
use std::ptr::{null, null_mut};

use crate::webview2::Hive;

use windows_sys::Win32::Foundation::{CloseHandle, ERROR_SUCCESS, HANDLE};
use windows_sys::Win32::System::JobObjects::{
    AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
    SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
    JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
};
use windows_sys::Win32::System::Registry::{
    RegGetValueW, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, RRF_RT_REG_SZ,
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
    let job = kill_on_close_job()?;
    // SAFETY: both handles are open for the duration of the call (`child` is borrowed).
    if unsafe { AssignProcessToJobObject(job.0, child.as_raw_handle()) } == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(job)
}

/// Whether [`contain`]'s job can be set up at all (`--self-test`); the job is closed again.
pub fn check_job_object() -> io::Result<()> {
    kill_on_close_job().map(drop)
}

fn kill_on_close_job() -> io::Result<Containment> {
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
    Ok(job)
}

/// A blocking error box: the launcher has no console in release builds, and the operator has to see
/// why the app did not come up.
pub fn alert(text: &str) {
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

/// A `REG_SZ` value; `None` when the key or value is missing, has
/// another type, or cannot be read. The result may end in the string's NUL.
pub fn read_reg_sz(hive: Hive, subkey: &str, value: &str) -> Option<String> {
    let root = match hive {
        Hive::LocalMachine => HKEY_LOCAL_MACHINE,
        Hive::CurrentUser => HKEY_CURRENT_USER,
    };
    let (subkey, value) = (wide(subkey), wide(value));
    let mut size = 0u32;
    // SAFETY: NUL-terminated strings that outlive the call; null data asks for the size only.
    let status = unsafe {
        RegGetValueW(
            root,
            subkey.as_ptr(),
            value.as_ptr(),
            RRF_RT_REG_SZ,
            null_mut(),
            null_mut(),
            &mut size,
        )
    };
    if status != ERROR_SUCCESS {
        return None;
    }
    let mut data = vec![0u16; (size as usize).div_ceil(2)];
    // SAFETY: as above; `data` holds `size` bytes. A value that grew in between fails here
    // (`ERROR_MORE_DATA`) and reads as missing.
    let status = unsafe {
        RegGetValueW(
            root,
            subkey.as_ptr(),
            value.as_ptr(),
            RRF_RT_REG_SZ,
            null_mut(),
            data.as_mut_ptr() as *mut c_void,
            &mut size,
        )
    };
    if status != ERROR_SUCCESS {
        return None;
    }
    data.truncate(size as usize / 2);
    Some(String::from_utf16_lossy(&data))
}

/// NUL-terminated UTF-16 for Win32.
fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(Some(0)).collect()
}
