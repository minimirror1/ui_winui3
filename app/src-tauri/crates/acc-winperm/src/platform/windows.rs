//! Windows Firewall (COM), WLAN, network adapters and the UAC round trip.

use std::ffi::c_void;
use std::net::Ipv4Addr;
use std::path::{Path, PathBuf};
use std::time::Duration;

use tokio::io::AsyncReadExt;
use tokio::net::windows::named_pipe::ServerOptions;
use windows::core::{Interface, BSTR, GUID, PCWSTR, PWSTR};
use windows::Win32::Foundation::{
    CloseHandle, ERROR_BUFFER_OVERFLOW, ERROR_SERVICE_NOT_ACTIVE, HANDLE, VARIANT_FALSE,
    VARIANT_TRUE, WAIT_OBJECT_0,
};
use windows::Win32::NetworkManagement::IpHelper::{
    GetAdaptersAddresses, GAA_FLAG_SKIP_ANYCAST, GAA_FLAG_SKIP_DNS_SERVER, GAA_FLAG_SKIP_MULTICAST,
    IP_ADAPTER_ADDRESSES_LH,
};
use windows::Win32::NetworkManagement::Ndis::IfOperStatusUp;
use windows::Win32::NetworkManagement::WiFi::{
    wlan_interface_state_connected, wlan_intf_opcode_current_connection, WlanCloseHandle,
    WlanEnumInterfaces, WlanFreeMemory, WlanGetProfile, WlanOpenHandle, WlanQueryInterface,
    WLAN_CONNECTION_ATTRIBUTES, WLAN_INTERFACE_INFO_LIST,
};
use windows::Win32::NetworkManagement::WindowsFirewall::{
    INetFwPolicy2, INetFwRule, NetFwPolicy2, NetFwRule, NET_FW_ACTION_ALLOW, NET_FW_PROFILE_TYPE2,
    NET_FW_RULE_DIR_IN,
};
use windows::Win32::Networking::WinSock::{AF_INET, SOCKADDR_IN};
use windows::Win32::Storage::FileSystem::{
    CreateFileW, WriteFile, FILE_GENERIC_WRITE, FILE_SHARE_NONE, OPEN_EXISTING,
    SECURITY_IDENTIFICATION, SECURITY_SQOS_PRESENT,
};
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CoUninitialize, IDispatch, CLSCTX_INPROC_SERVER,
    COINIT_APARTMENTTHREADED, COINIT_MULTITHREADED,
};
use windows::Win32::System::Ole::IEnumVARIANT;
use windows::Win32::System::Threading::{GetExitCodeProcess, WaitForSingleObject};
use windows::Win32::System::Variant::VARIANT;
use windows::Win32::UI::Shell::{
    ShellExecuteExW, SEE_MASK_FLAG_NO_UI, SEE_MASK_NOASYNC, SEE_MASK_NOCLOSEPROCESS,
    SHELLEXECUTEINFOW,
};
use windows::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, SW_HIDE};

use super::System;
use crate::adapters::{default_route, is_candidate, Adapter, AdapterKind};
use crate::elevate::{
    launch_failure, LanWebFirewall, Outcome, Reply, Request, Task, HELPER_EXE, REPLY_LIMIT,
};
use crate::firewall::{
    blocks, FirewallSnapshot, ObservedRule, RuleSpec, EVERY_PROFILE, LAN_WEB_RULE_NAME,
    PROTOCOL_TCP, REMOTE_ADDRESSES, RULE_GROUP, RULE_NAME,
};
use crate::wifi::{parse_profile, plain_password, Password, WifiConnection};

/// How long the helper may work after the user accepted the prompt.
const HELPER_TIMEOUT: Duration = Duration::from_secs(30);
/// `NET_FW_PROFILE2_ALL`
const ALL_PROFILES: i32 = i32::MAX;
const IF_TYPE_ETHERNET: u32 = 6;
const IF_TYPE_WIFI: u32 = 71;
const WLAN_PROFILE_GET_PLAINTEXT_KEY: u32 = 4;

#[derive(Debug, Clone, Copy)]
pub struct WindowsSystem;

impl System for WindowsSystem {
    fn supported(&self) -> bool {
        true
    }

    fn app_exe(&self) -> PathBuf {
        std::env::current_exe().unwrap_or_default()
    }

    fn firewall(&self) -> Result<FirewallSnapshot, String> {
        let _com = Com::start(false)?;
        read_firewall().map_err(text)
    }

    fn adapters(&self) -> Vec<Adapter> {
        read_adapters().unwrap_or_else(|code| {
            tracing::warn!(code, "could not list the network adapters");
            Vec::new()
        })
    }

    fn default_route(&self) -> Option<Ipv4Addr> {
        default_route()
    }

    fn wifi(&self) -> WifiConnection {
        read_wifi().unwrap_or_else(WifiConnection::Unknown)
    }

    fn elevate(&self, task: &Task) -> Outcome {
        // ShellExecuteEx wants a single-threaded COM apartment and the pipe wants a runtime: a
        // thread of its own has room for both.
        std::thread::scope(|scope| {
            scope
                .spawn(|| run_helper(task))
                .join()
                .unwrap_or_else(|_| Outcome::Failed("the helper thread stopped".to_owned()))
        })
    }
}

fn text(error: windows::core::Error) -> String {
    error.to_string()
}

fn wide(value: &str) -> Vec<u16> {
    value.encode_utf16().chain([0]).collect()
}

/// COM for the current thread.
struct Com {
    started: bool,
}

impl Com {
    fn start(single_threaded: bool) -> Result<Self, String> {
        let mode = if single_threaded {
            COINIT_APARTMENTTHREADED
        } else {
            COINIT_MULTITHREADED
        };
        // SAFETY: balanced by `Drop` when it succeeds. Failing with RPC_E_CHANGED_MODE means the
        // thread already has COM in the other mode, which is just as good here.
        let started = unsafe { CoInitializeEx(None, mode) }.is_ok();
        Ok(Self { started })
    }
}

impl Drop for Com {
    fn drop(&mut self) {
        if self.started {
            // SAFETY: pairs with the successful CoInitializeEx on this same thread.
            unsafe { CoUninitialize() }
        }
    }
}

fn policy() -> windows::core::Result<INetFwPolicy2> {
    // SAFETY: COM is started on this thread by every caller.
    unsafe { CoCreateInstance(&NetFwPolicy2, None, CLSCTX_INPROC_SERVER) }
}

/// Every inbound rule, with its COM object.
fn inbound_rules(policy: &INetFwPolicy2) -> windows::core::Result<Vec<(INetFwRule, ObservedRule)>> {
    let mut found = Vec::new();
    // SAFETY: plain COM calls; `slot` outlives the call that fills it.
    unsafe {
        let rules: IEnumVARIANT = policy.Rules()?._NewEnum()?.cast()?;
        loop {
            let mut slot = [VARIANT::default()];
            let mut fetched = 0;
            rules.Next(&mut slot, &mut fetched).ok()?;
            if fetched == 0 {
                return Ok(found);
            }
            let rule: INetFwRule = IDispatch::try_from(&slot[0])?.cast()?;
            if rule.Direction()? == NET_FW_RULE_DIR_IN {
                // One rule Windows itself cannot describe must not hide all the others.
                if let Ok(observed) = observe(&rule) {
                    found.push((rule, observed));
                }
            }
        }
    }
}

fn observe(rule: &INetFwRule) -> windows::core::Result<ObservedRule> {
    // SAFETY: property getters. Empty ones (no program, no ports) come back as empty strings.
    unsafe {
        Ok(ObservedRule {
            name: rule.Name()?.to_string(),
            enabled: rule.Enabled()?.as_bool(),
            allow: rule.Action()? == NET_FW_ACTION_ALLOW,
            protocol: rule.Protocol()?,
            local_ports: rule.LocalPorts().unwrap_or_default().to_string(),
            remote_addresses: rule.RemoteAddresses().unwrap_or_default().to_string(),
            profiles: rule.Profiles()?,
            application: rule.ApplicationName().unwrap_or_default().to_string(),
        })
    }
}

fn read_firewall() -> windows::core::Result<FirewallSnapshot> {
    let policy = policy()?;
    // SAFETY: property getters.
    let current = unsafe { policy.CurrentProfileTypes()? };
    let mut enabled = false;
    for profile in [1, 2, 4] {
        if current & profile != 0 {
            // SAFETY: as above.
            enabled |=
                unsafe { policy.get_FirewallEnabled(NET_FW_PROFILE_TYPE2(profile))? }.as_bool();
        }
    }
    Ok(FirewallSnapshot {
        // No profile in use: no network yet, and the rule is needed once there is one.
        enabled: enabled || current & EVERY_PROFILE == 0,
        inbound: inbound_rules(&policy)?
            .into_iter()
            .map(|(_, seen)| seen)
            .collect(),
    })
}

/// Opens the port (administrators only): one fresh rule, and no block rule for the same program.
pub fn allow_in_firewall(spec: &RuleSpec) -> Result<(), String> {
    let _com = Com::start(false)?;
    write_rule_named(
        RULE_NAME,
        "Lets a phone on the same network send wallpaper photos to this PC.",
        &[spec.port],
        &spec.exe,
    )
    .map_err(text)
}

/// Opens the 로컬 웹 제어 ports (administrators only) in a rule of their own; the wallpaper rule
/// is never touched.
pub fn allow_lan_web_in_firewall(exe: &Path, rule: &LanWebFirewall) -> Result<(), String> {
    let _com = Com::start(false)?;
    write_rule_named(
        LAN_WEB_RULE_NAME,
        "Lets phones on the same network open the ACC2 LAN web control page.",
        &rule.ports(),
        exe,
    )
    .map_err(text)
}

fn write_rule_named(
    name: &str,
    description: &str,
    ports: &[u16],
    exe: &Path,
) -> windows::core::Result<()> {
    let policy = policy()?;
    let ports: Vec<String> = ports.iter().map(u16::to_string).collect();
    // SAFETY: plain COM calls on live objects.
    unsafe {
        let rules = policy.Rules()?;
        let outdated = inbound_rules(&policy)?
            .into_iter()
            .filter(|(_, seen)| seen.name == name || blocks(seen, exe));
        for (index, (rule, _)) in outdated.enumerate() {
            // `Remove` goes by name and names need not be unique: rename this one first, so that
            // nothing else with its name goes with it.
            let unique = BSTR::from(format!("{name} (old {} {index})", std::process::id()));
            rule.SetName(&unique)?;
            rules.Remove(&unique)?;
        }

        let rule: INetFwRule = CoCreateInstance(&NetFwRule, None, CLSCTX_INPROC_SERVER)?;
        rule.SetName(&BSTR::from(name))?;
        rule.SetDescription(&BSTR::from(description))?;
        rule.SetGrouping(&BSTR::from(RULE_GROUP))?;
        rule.SetApplicationName(&BSTR::from(exe.to_string_lossy().as_ref()))?;
        // The protocol has to be set before the ports.
        rule.SetProtocol(PROTOCOL_TCP)?;
        rule.SetLocalPorts(&BSTR::from(ports.join(",")))?;
        rule.SetRemoteAddresses(&BSTR::from(REMOTE_ADDRESSES))?;
        rule.SetDirection(NET_FW_RULE_DIR_IN)?;
        rule.SetProfiles(ALL_PROFILES)?;
        rule.SetEdgeTraversal(VARIANT_FALSE)?;
        rule.SetAction(NET_FW_ACTION_ALLOW)?;
        rule.SetEnabled(VARIANT_TRUE)?;
        rules.Add(&rule)
    }
}

fn read_adapters() -> Result<Vec<Adapter>, u32> {
    let flags = GAA_FLAG_SKIP_ANYCAST | GAA_FLAG_SKIP_MULTICAST | GAA_FLAG_SKIP_DNS_SERVER;
    let mut size = 16 * 1024u32;
    // u64s, so the structures in the buffer are aligned.
    let mut buffer: Vec<u64>;
    let mut attempts = 0;
    loop {
        buffer = vec![0; (size as usize).div_ceil(8)];
        // SAFETY: `size` is the buffer's size in bytes; on overflow it becomes the size needed.
        let code = unsafe {
            GetAdaptersAddresses(
                u32::from(AF_INET.0),
                flags,
                None,
                Some(buffer.as_mut_ptr().cast()),
                &mut size,
            )
        };
        attempts += 1;
        match code {
            0 => break,
            code if code == ERROR_BUFFER_OVERFLOW.0 && attempts < 4 => {}
            code => return Err(code),
        }
    }

    let mut found = Vec::new();
    let mut next: *const IP_ADAPTER_ADDRESSES_LH = buffer.as_ptr().cast();
    // SAFETY: Windows filled the buffer with a linked list whose pointers stay inside it.
    while let Some(adapter) = unsafe { next.as_ref() } {
        next = adapter.Next;
        if adapter.OperStatus != IfOperStatusUp {
            continue;
        }
        // SAFETY: NUL-terminated strings and sockaddrs inside the same buffer; an AF_INET query
        // only returns IPv4 addresses.
        unsafe {
            let name = adapter.FriendlyName.to_string().unwrap_or_default();
            let description = adapter.Description.to_string().unwrap_or_default();
            let Some(unicast) = adapter.FirstUnicastAddress.as_ref() else {
                continue;
            };
            let Some(socket) = unicast.Address.lpSockaddr.cast::<SOCKADDR_IN>().as_ref() else {
                continue;
            };
            let address = Ipv4Addr::from(u32::from_be(socket.sin_addr.S_un.S_addr));
            if is_candidate(&name, &description, address) {
                found.push(Adapter {
                    name,
                    kind: match adapter.IfType {
                        IF_TYPE_ETHERNET => AdapterKind::Ethernet,
                        IF_TYPE_WIFI => AdapterKind::Wifi,
                        _ => AdapterKind::Other,
                    },
                    address,
                });
            }
        }
    }
    Ok(found)
}

/// An open WLAN client handle.
struct Wlan(HANDLE);

impl Wlan {
    fn open() -> Result<Self, u32> {
        let (mut version, mut handle) = (0, HANDLE::default());
        // SAFETY: out-pointers to locals; 2 is the client version for Vista and later.
        match unsafe { WlanOpenHandle(2, None, &mut version, &mut handle) } {
            0 => Ok(Self(handle)),
            code => Err(code),
        }
    }

    /// The Wi-Fi adapters and whether each is connected.
    fn interfaces(&self) -> Result<Vec<(GUID, bool)>, u32> {
        let mut list: *mut WLAN_INTERFACE_INFO_LIST = std::ptr::null_mut();
        // SAFETY: on success `list` points to a list of `dwNumberOfItems` entries to be freed.
        unsafe {
            match WlanEnumInterfaces(self.0, None, &mut list) {
                0 => {}
                code => return Err(code),
            }
            let entries = std::slice::from_raw_parts(
                std::ptr::addr_of!((*list).InterfaceInfo).cast(),
                (*list).dwNumberOfItems as usize,
            )
            .iter()
            .map(
                |entry: &windows::Win32::NetworkManagement::WiFi::WLAN_INTERFACE_INFO| {
                    (
                        entry.InterfaceGuid,
                        entry.isState == wlan_interface_state_connected,
                    )
                },
            )
            .collect();
            WlanFreeMemory(list.cast());
            Ok(entries)
        }
    }

    fn connection(&self, interface: &GUID) -> Result<WLAN_CONNECTION_ATTRIBUTES, u32> {
        let (mut size, mut data) = (0, std::ptr::null_mut::<c_void>());
        // SAFETY: on success `data` is a WLAN_CONNECTION_ATTRIBUTES to be freed.
        unsafe {
            match WlanQueryInterface(
                self.0,
                interface,
                wlan_intf_opcode_current_connection,
                None,
                &mut size,
                &mut data,
                None,
            ) {
                0 => {}
                code => return Err(code),
            }
            let attributes = data.cast::<WLAN_CONNECTION_ATTRIBUTES>().read_unaligned();
            WlanFreeMemory(data);
            Ok(attributes)
        }
    }

    fn profile(&self, interface: &GUID, name: &str, plain_key: bool) -> Result<String, u32> {
        let name = wide(name);
        let mut flags = if plain_key {
            WLAN_PROFILE_GET_PLAINTEXT_KEY
        } else {
            0
        };
        let mut xml = PWSTR::null();
        // SAFETY: `name` is NUL-terminated; on success `xml` is a string to be freed.
        unsafe {
            match WlanGetProfile(
                self.0,
                interface,
                PCWSTR(name.as_ptr()),
                None,
                &mut xml,
                Some(&mut flags),
                None,
            ) {
                0 => {}
                code => return Err(code),
            }
            let text = String::from_utf16_lossy(xml.as_wide());
            WlanFreeMemory(xml.0.cast());
            Ok(text)
        }
    }
}

impl Drop for Wlan {
    fn drop(&mut self) {
        // SAFETY: the handle came from WlanOpenHandle.
        unsafe { WlanCloseHandle(self.0, None) };
    }
}

fn read_wifi() -> Result<WifiConnection, String> {
    let failed = |what: &str, code: u32| format!("{what} ({code})");
    let wlan = match Wlan::open() {
        Ok(wlan) => wlan,
        // A PC without Wi-Fi does not run the WLAN service.
        Err(code) if code == ERROR_SERVICE_NOT_ACTIVE.0 => return Ok(WifiConnection::NotConnected),
        Err(code) => return Err(failed("WlanOpenHandle", code)),
    };
    let interfaces = wlan
        .interfaces()
        .map_err(|code| failed("WlanEnumInterfaces", code))?;
    let Some((interface, _)) = interfaces.into_iter().find(|(_, connected)| *connected) else {
        return Ok(WifiConnection::NotConnected);
    };
    // Windows 11 24H2 answers "access denied" here while location access is off.
    let connection = wlan
        .connection(&interface)
        .map_err(|code| failed("WlanQueryInterface", code))?;
    let name = until_nul(&connection.strProfileName);
    let ssid = connection.wlanAssociationAttributes.dot11Ssid;
    let locked = wlan
        .profile(&interface, &name, false)
        .map_err(|code| failed("WlanGetProfile", code))?;
    // Without administrator rights Windows leaves the key encrypted, unless this user made the
    // profile on some versions. Either way the XML says so itself.
    let unlocked = wlan.profile(&interface, &name, true).ok();
    let length = (ssid.uSSIDLength as usize).min(ssid.ucSSID.len());
    parse_profile(&ssid.ucSSID[..length], &name, &locked, unlocked.as_deref())
        .map(WifiConnection::Connected)
}

fn until_nul(text: &[u16]) -> String {
    let end = text
        .iter()
        .position(|unit| *unit == 0)
        .unwrap_or(text.len());
    String::from_utf16_lossy(&text[..end])
}

/// The saved password of a Wi-Fi profile (administrators only).
pub fn read_wifi_password(profile: &str) -> Result<Password, String> {
    let wlan = Wlan::open().map_err(|code| format!("WlanOpenHandle ({code})"))?;
    let interfaces = wlan
        .interfaces()
        .map_err(|code| format!("WlanEnumInterfaces ({code})"))?;
    let mut last = "no Wi-Fi adapter".to_owned();
    for (interface, _) in interfaces {
        match wlan.profile(&interface, profile, true) {
            Ok(xml) => match plain_password(&xml) {
                Some(password) => return Ok(password),
                None => last = "Windows kept the password encrypted".to_owned(),
            },
            Err(code) => last = format!("WlanGetProfile ({code})"),
        }
    }
    Err(last)
}

/// A handle closed on drop.
struct Process(HANDLE);

impl Process {
    fn exit_code(&self) -> Option<u32> {
        // SAFETY: a live process handle.
        unsafe {
            if WaitForSingleObject(self.0, 0) != WAIT_OBJECT_0 {
                return None;
            }
            let mut code = 0;
            GetExitCodeProcess(self.0, &mut code).ok()?;
            Some(code)
        }
    }
}

impl Drop for Process {
    fn drop(&mut self) {
        // SAFETY: owned by this value.
        let _ = unsafe { CloseHandle(self.0) };
    }
}

fn run_helper(task: &Task) -> Outcome {
    let failed = |error: std::io::Error| Outcome::Failed(error.to_string());
    let helper = match std::env::current_exe() {
        Ok(exe) => exe.with_file_name(HELPER_EXE),
        Err(error) => return failed(error),
    };
    let request = match Request::new(task.clone()) {
        Ok(request) => request,
        Err(error) => return Outcome::Failed(error),
    };
    let runtime = match tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
    {
        Ok(runtime) => runtime,
        Err(error) => return failed(error),
    };
    runtime.block_on(async {
        // First and only instance, local clients only: the helper can write, nobody can squat it.
        let mut pipe = match ServerOptions::new()
            .access_outbound(false)
            .first_pipe_instance(true)
            .reject_remote_clients(true)
            .max_instances(1)
            .create(request.pipe_name())
        {
            Ok(pipe) => pipe,
            Err(error) => return failed(error),
        };
        // Blocks until the prompt is answered.
        let process = match launch_elevated(&helper, &request.arguments()) {
            Ok(process) => process,
            Err(outcome) => return outcome,
        };

        let read = async {
            let mut answer = Vec::new();
            pipe.connect().await?;
            let outcome = (&mut pipe).take(REPLY_LIMIT).read_to_end(&mut answer).await;
            match outcome {
                // The helper closing its end is how the answer ends.
                Err(error) if error.kind() != std::io::ErrorKind::BrokenPipe => Err(error),
                _ => Ok(answer),
            }
        };
        let exited = async {
            loop {
                if let Some(code) = process.exit_code() {
                    // An answer sent right before exiting is still on its way.
                    tokio::time::sleep(Duration::from_secs(1)).await;
                    return code;
                }
                tokio::time::sleep(Duration::from_millis(200)).await;
            }
        };
        tokio::select! {
            answer = read => match answer {
                Ok(answer) => Reply::parse(&answer, task).map_or_else(Outcome::Failed, Outcome::Done),
                Err(error) => failed(error),
            },
            code = exited => Outcome::Failed(format!("the helper stopped with code {code}")),
            () = tokio::time::sleep(HELPER_TIMEOUT) => {
                Outcome::Failed("the helper did not answer".to_owned())
            }
        }
    })
}

fn launch_elevated(helper: &Path, arguments: &str) -> Result<Process, Outcome> {
    let _com = Com::start(true).map_err(Outcome::Failed)?;
    let file = wide(&helper.to_string_lossy());
    let verb = wide("runas");
    let arguments = wide(arguments);
    let mut info = SHELLEXECUTEINFOW {
        cbSize: size_of::<SHELLEXECUTEINFOW>() as u32,
        fMask: SEE_MASK_NOCLOSEPROCESS | SEE_MASK_NOASYNC | SEE_MASK_FLAG_NO_UI,
        // Ties the prompt to the app, so it opens in front instead of flashing in the taskbar.
        // SAFETY: takes nothing.
        hwnd: unsafe { GetForegroundWindow() },
        lpVerb: PCWSTR(verb.as_ptr()),
        lpFile: PCWSTR(file.as_ptr()),
        lpParameters: PCWSTR(arguments.as_ptr()),
        nShow: SW_HIDE.0,
        ..Default::default()
    };
    // SAFETY: the strings are NUL-terminated and outlive the call.
    match unsafe { ShellExecuteExW(&mut info) } {
        Ok(()) if !info.hProcess.is_invalid() => Ok(Process(info.hProcess)),
        Ok(()) => Err(Outcome::Failed("the helper did not start".to_owned())),
        Err(error) => {
            // HRESULT_FROM_WIN32 keeps the code in the low 16 bits.
            let code = error.code().0 as u32 & 0xFFFF;
            Err(launch_failure(code, &error.message()))
        }
    }
}

/// The helper's side of the pipe.
pub fn send_reply(pipe_name: &str, reply: &Reply) -> Result<(), String> {
    let bytes = serde_json::to_vec(reply).map_err(|error| error.to_string())?;
    let name = wide(pipe_name);
    // SAFETY: `name` is NUL-terminated and the handle is closed once. SECURITY_IDENTIFICATION keeps
    // the pipe's owner from acting with this administrator's rights.
    unsafe {
        let pipe = CreateFileW(
            PCWSTR(name.as_ptr()),
            FILE_GENERIC_WRITE.0,
            FILE_SHARE_NONE,
            None,
            OPEN_EXISTING,
            SECURITY_SQOS_PRESENT | SECURITY_IDENTIFICATION,
            None,
        )
        .map_err(text)?;
        let mut written = 0;
        let outcome = WriteFile(pipe, Some(&bytes), Some(&mut written), None).map_err(text);
        let _ = CloseHandle(pipe);
        outcome?;
        if written as usize != bytes.len() {
            return Err("the answer was cut short".to_owned());
        }
    }
    Ok(())
}
