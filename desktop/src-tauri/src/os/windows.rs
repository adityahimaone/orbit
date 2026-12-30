use super::Program;
use std::{
    ffi::OsStr,
    os::windows::process::CommandExt,
    path::{Path, PathBuf},
    process::{Command, Stdio},
};

#[path = "windows_notify.rs"]
pub mod notify;

use windows::{
    Security::Credentials::UI::{UserConsentVerificationResult, UserConsentVerifier},
    Win32::{
        Foundation::{HLOCAL, HWND, LocalFree},
        Security::Cryptography::{CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN, CryptProtectData, CryptUnprotectData},
        System::{
            Com::{CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED, CoCreateInstance, CoInitializeEx},
            Power::{ES_CONTINUOUS, ES_SYSTEM_REQUIRED, GetSystemPowerStatus, SYSTEM_POWER_STATUS, SetThreadExecutionState},
            SystemInformation::GetTickCount,
            WinRT::IUserConsentVerifierInterop,
        },
        UI::{
            Accessibility::{CUIAutomation, IUIAutomation, IUIAutomationTextPattern, UIA_TextPatternId},
            Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO},
        },
    },
    core::{HSTRING, factory},
};
use windows_future::IAsyncOperation;

const NO_WINDOW: u32 = 0x0800_0000;

pub const CURL: &str = r"C:\Windows\System32\curl.exe";
pub const INSTALLER: &str = "-setup.exe";

/// Without a black window of its own.
pub fn command(program: impl AsRef<OsStr>) -> Command {
    let mut c = Command::new(program);
    c.creation_flags(NO_WINDOW);
    c
}

pub fn tailscale() -> Option<PathBuf> {
    Some(PathBuf::from(r"C:\Program Files\Tailscale\tailscale.exe")).filter(|p| p.exists())
}

/// The installer closes this app if it still runs, and opens the new one.
pub fn replace(installer: &Path, _version: &str) -> Result<(), String> {
    Command::new(installer).args(["/P", "/R", "/UPDATE"]).spawn().map(drop).map_err(|_| "not_started".into())
}

/// Encrypts or decrypts with a key that Windows keeps for this user.
fn protect(b: &[u8], close: bool) -> Option<Vec<u8>> {
    let from = CRYPT_INTEGER_BLOB { cbData: b.len().try_into().ok()?, pbData: b.as_ptr().cast_mut() };
    let mut to = CRYPT_INTEGER_BLOB::default();
    unsafe {
        if close {
            CryptProtectData(&from, None, None, None, None, CRYPTPROTECT_UI_FORBIDDEN, &mut to).ok()?;
        } else {
            CryptUnprotectData(&from, None, None, None, None, CRYPTPROTECT_UI_FORBIDDEN, &mut to).ok()?;
        }
        let out = std::slice::from_raw_parts(to.pbData, to.cbData as usize).to_vec();
        LocalFree(Some(HLOCAL(to.pbData.cast())));
        Some(out)
    }
}
pub fn seal(plain: &[u8]) -> Option<Vec<u8>> {
    protect(plain, true)
}
pub fn unseal(sealed: &[u8]) -> Option<Vec<u8>> {
    protect(sealed, false)
}

/// Windows asks for no permission here.
pub fn may_select(_ask: bool) -> bool {
    true
}

/// The text that is selected in the app in front, if that app says it. It gets half a second.
pub fn selection() -> Option<String> {
    let read = || -> windows::core::Result<String> {
        unsafe {
            CoInitializeEx(None, COINIT_MULTITHREADED).ok()?;
            let ui: IUIAutomation = CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER)?;
            let field = ui.GetFocusedElement()?;
            if field.CurrentIsPassword()?.as_bool() {
                return Ok(String::new());
            }
            let text: IUIAutomationTextPattern = field.GetCurrentPatternAs(UIA_TextPatternId)?;
            Ok(text.GetSelection()?.GetElement(0)?.GetText(8000)?.to_string())
        }
    };
    let (tell, answer) = std::sync::mpsc::channel();
    std::thread::spawn(move || tell.send(read().ok()));
    answer.recv_timeout(std::time::Duration::from_millis(500)).ok().flatten()
}

pub fn idle() -> u64 {
    let mut i = LASTINPUTINFO { cbSize: size_of::<LASTINPUTINFO>() as u32, dwTime: 0 };
    if !unsafe { GetLastInputInfo(&mut i) }.as_bool() {
        return 0;
    }
    // The clock of Windows starts again after 49 days.
    u64::from(unsafe { GetTickCount() }.wrapping_sub(i.dwTime) / 1000)
}

pub fn battery() -> Option<(u8, bool)> {
    let mut s = SYSTEM_POWER_STATUS::default();
    unsafe { GetSystemPowerStatus(&mut s) }.ok()?;
    (s.BatteryFlag & 128 == 0 && s.BatteryLifePercent <= 100).then_some((s.BatteryLifePercent, s.ACLineStatus == 0))
}

/// Windows Hello, or the PIN of this computer.
pub fn unlock(why: &str, window: Option<isize>) -> Result<(), String> {
    let ask = || -> windows::core::Result<UserConsentVerificationResult> {
        let i = factory::<UserConsentVerifier, IUserConsentVerifierInterop>()?;
        let hwnd = HWND(window.unwrap_or_default() as _);
        let done: IAsyncOperation<UserConsentVerificationResult> = unsafe { i.RequestVerificationForWindowAsync(hwnd, &HSTRING::from(why)) }?;
        done.get()
    };
    match ask() {
        Ok(UserConsentVerificationResult::Verified) => Ok(()),
        Ok(UserConsentVerificationResult::DeviceNotPresent | UserConsentVerificationResult::NotConfiguredForUser | UserConsentVerificationResult::DisabledByPolicy) => Err("no_unlock".into()),
        _ => Err("not_confirmed".into()),
    }
}

fn local(path: &str) -> Option<PathBuf> {
    let all = ["LocalAppData", "ProgramFiles"].map(|v| std::env::var_os(v).map(|d| PathBuf::from(d).join(path)));
    all.into_iter().flatten().find(|p| p.exists())
}

const EDITORS: [(&str, &str, &str); 4] = [
    ("Cursor", r"Programs\cursor\Cursor.exe", r"cursor\Cursor.exe"),
    ("VS Code", r"Programs\Microsoft VS Code\Code.exe", r"Microsoft VS Code\Code.exe"),
    ("Zed", r"Programs\Zed\Zed.exe", r"Zed\Zed.exe"),
    ("Windsurf", r"Programs\Windsurf\Windsurf.exe", r"Windsurf\Windsurf.exe"),
];
const TERMINAL: &str = r"Microsoft\WindowsApps\wt.exe";

fn find(id: &str) -> Option<PathBuf> {
    if id == "Windows Terminal" {
        // An alias of the Store, which `exists` can not follow.
        return std::env::var_os("LocalAppData").map(|d| PathBuf::from(d).join(TERMINAL)).filter(|p| p.symlink_metadata().is_ok());
    }
    EDITORS.iter().find(|e| e.0 == id).and_then(|e| local(e.1).or_else(|| local(e.2)))
}
fn program(id: &str) -> Program {
    Program { id: id.into(), name: id.into() }
}
pub fn editors() -> Vec<Program> {
    EDITORS.iter().filter(|e| find(e.0).is_some()).map(|e| program(e.0)).collect()
}
pub fn terminals() -> Vec<Program> {
    ["Windows Terminal"].iter().filter(|t| find(t).is_some()).map(|t| program(t)).chain([program("PowerShell")]).collect()
}

/// Without a program it is shown in Explorer.
pub fn open(id: Option<&str>, dir: &Path) -> Result<(), String> {
    let mut c = match id {
        None => Command::new("explorer.exe"),
        Some("PowerShell") => {
            let mut c = Command::new("powershell.exe");
            c.arg("-NoExit").current_dir(dir).creation_flags(0x10); // a window of its own
            return c.spawn().map(drop).map_err(|_| "not_opened".into());
        }
        Some(id) => Command::new(find(id).ok_or("not_opened")?),
    };
    if id == Some("Windows Terminal") {
        c.arg("-d");
    }
    c.arg(dir).stdout(Stdio::null()).stderr(Stdio::null()).spawn().map(drop).map_err(|_| "not_opened".into())
}

/// Runs what `orbit-link install` entered to be run at login.
pub fn link_file() -> Option<PathBuf> {
    let out = command("reg").args(["query", r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run", "/v", "OrbitLink"]).output().ok()?;
    String::from_utf8_lossy(&out.stdout).split('"').nth(1).map(PathBuf::from)
}

pub fn link_installed() -> bool {
    link_file().is_some()
}

pub fn start_link() -> Result<(), String> {
    let bin = link_file().ok_or("not_installed")?;
    Command::new(bin).arg("start").creation_flags(NO_WINDOW).spawn().map(drop).map_err(|_| "not_started".into())
}

/// Holds as long as the thread that asked lives, so it is always asked from the same one.
#[derive(Default)]
pub struct Awake;
impl Awake {
    pub fn set(&mut self, on: bool) {
        unsafe { SetThreadExecutionState(if on { ES_CONTINUOUS | ES_SYSTEM_REQUIRED } else { ES_CONTINUOUS }) };
    }
}

pub fn settings_page(_url: &str) -> Result<(), String> {
    Err("not_here".into())
}

/// No sound of our own: the system plays one with its notifications.
pub fn chime(_app: &tauri::AppHandle) {}

/// Seconds that the clock here is ahead of UTC now.
pub fn zone(_at: i64) -> i64 {
    use windows::Win32::System::SystemInformation::{GetLocalTime, GetSystemTime};
    let (here, utc) = unsafe { (GetLocalTime(), GetSystemTime()) };
    let minutes = |t: &windows::Win32::Foundation::SYSTEMTIME| i64::from(t.wHour) * 60 + i64::from(t.wMinute);
    let day = match (i64::from(here.wDayOfWeek) - i64::from(utc.wDayOfWeek)).rem_euclid(7) {
        1 => 1440,
        6 => -1440,
        _ => 0,
    };
    // Zones are quarters of an hour, and a minute may have begun between the two.
    let ahead = minutes(&here) - minutes(&utc) + day;
    (ahead as f64 / 15.0).round() as i64 * 900
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn asks_the_system() {
        assert!(idle() < 60 * 60 * 24 * 60);
        let _ = battery();
        let mut a = Awake;
        a.set(true);
        a.set(false);
        assert_eq!(unseal(&seal(b"plan").unwrap()).unwrap(), b"plan");
        assert_eq!(unseal(b"damaged"), None);
        let _ = selection();
        assert!(terminals().iter().any(|t| t.id == "PowerShell"));
    }
}
