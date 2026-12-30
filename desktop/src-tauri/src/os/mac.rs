use super::Program;
use block2::RcBlock;
use objc2::rc::Retained;
use objc2_foundation::{NSDictionary, NSError, NSNumber, NSString, ns_string};
use objc2_local_authentication::{LAContext, LAPolicy};
use std::{
    ffi::{OsStr, c_void},
    io::Write,
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{OnceLock, mpsc},
};

#[path = "mac_notify.rs"]
pub mod notify;

pub const CURL: &str = "/usr/bin/curl";
pub const INSTALLER: &str = ".dmg";

/// Opens a page of System Settings, named by its address.
pub fn settings_page(url: &str) -> Result<(), String> {
    Command::new("/usr/bin/open").arg(url).status().map(drop).map_err(|_| "not_opened".into())
}

/// The sound of a card.
pub fn chime(app: &tauri::AppHandle) {
    let _ = app.run_on_main_thread(|| {
        if let Some(s) = objc2_app_kit::NSSound::soundNamed(&NSString::from_str("Glass")) {
            s.play();
        }
    });
}

pub fn command(program: impl AsRef<OsStr>) -> Command {
    Command::new(program)
}

const LABEL: &str = "space.adityahimaone.orbit-link";

#[link(name = "CoreGraphics", kind = "framework")]
unsafe extern "C" {
    fn CGEventSourceSecondsSinceLastEventType(state: i32, event: u32) -> f64;
    fn getuid() -> u32;
}

/// Seconds since the last key, click or movement of this session.
pub fn idle() -> u64 {
    // kCGEventSourceStateCombinedSessionState, kCGAnyInputEventType
    unsafe { CGEventSourceSecondsSinceLastEventType(0, u32::MAX) }.max(0.0) as u64
}

/// The charge, and whether it is going down. None without a battery.
pub fn battery() -> Option<(u8, bool)> {
    let out = Command::new("/usr/bin/pmset").args(["-g", "batt"]).output().ok()?;
    read_battery(&String::from_utf8_lossy(&out.stdout))
}

fn read_battery(s: &str) -> Option<(u8, bool)> {
    let percent = s.split('%').next()?.rsplit(|c: char| !c.is_ascii_digit()).next()?.parse().ok()?;
    Some((percent, s.contains("'Battery Power'")))
}

/// Touch ID, or the password of the Mac.
pub fn unlock(why: &str, _window: Option<isize>) -> Result<(), String> {
    let (tell, answer) = mpsc::channel();
    let context: Retained<LAContext> = unsafe { LAContext::new() };
    let reply = RcBlock::new(move |ok: objc2::runtime::Bool, _: *mut NSError| {
        let _ = tell.send(ok.as_bool());
    });
    unsafe { context.evaluatePolicy_localizedReason_reply(LAPolicy::DeviceOwnerAuthentication, &NSString::from_str(why), &reply) };
    match answer.recv() {
        Ok(true) => Ok(()),
        _ => Err("not_confirmed".into()),
    }
}

fn installed(names: &[&str]) -> Vec<Program> {
    let mut dirs = vec!["/Applications".into(), "/Applications/Utilities".into(), "/System/Applications/Utilities".into()];
    dirs.extend(std::env::home_dir().map(|h| h.join("Applications")));
    let there = |n: &str| dirs.iter().any(|d: &std::path::PathBuf| d.join(format!("{n}.app")).exists());
    names.iter().filter(|n| there(n)).map(|n| Program { id: n.to_string(), name: n.replace("Visual Studio Code", "VS Code") }).collect()
}
pub fn editors() -> Vec<Program> {
    installed(&["Cursor", "Visual Studio Code", "Zed", "Windsurf", "Sublime Text", "WebStorm", "Xcode"])
}
pub fn terminals() -> Vec<Program> {
    installed(&["Ghostty", "iTerm", "Warp", "kitty", "Terminal"])
}

/// Without a program it is shown in Finder.
pub fn open(program: Option<&str>, dir: &Path) -> Result<(), String> {
    let mut c = Command::new("/usr/bin/open");
    if let Some(p) = program {
        c.args(["-a", p]);
    }
    let done = c.arg(dir).stdout(Stdio::null()).stderr(Stdio::null()).status();
    if done.is_ok_and(|s| s.success()) { Ok(()) } else { Err("not_opened".into()) }
}

fn agent_file() -> PathBuf {
    std::env::home_dir().unwrap_or_default().join(format!("Library/LaunchAgents/{LABEL}.plist"))
}

/// The program that starts at login.
pub fn link_file() -> Option<PathBuf> {
    let out = Command::new("/usr/bin/plutil").args(["-extract", "ProgramArguments.0", "raw", "-o", "-"]).arg(agent_file()).output().ok()?;
    let file = String::from_utf8(out.stdout).ok()?;
    (out.status.success() && !file.trim().is_empty()).then(|| file.trim().into())
}

pub fn link_installed() -> bool {
    agent_file().exists()
}

pub fn start_link() -> Result<(), String> {
    let file = agent_file();
    if !file.exists() {
        return Err("not_installed".into());
    }
    let domain = format!("gui/{}", unsafe { getuid() });
    let run = |args: &[&str]| Command::new("/bin/launchctl").args(args).stdout(Stdio::null()).stderr(Stdio::null()).status().is_ok_and(|s| s.success());
    // Loaded but not running, or not loaded at all.
    if run(&["kickstart", &format!("{domain}/{LABEL}")]) || run(&["bootstrap", &domain, &file.to_string_lossy()]) { Ok(()) } else { Err("not_started".into()) }
}

pub fn tailscale() -> Option<PathBuf> {
    ["/Applications/Tailscale.app/Contents/MacOS/Tailscale", "/opt/homebrew/bin/tailscale", "/usr/local/bin/tailscale"].iter().map(PathBuf::from).find(|p| p.exists())
}

const SERVICE: &str = "orbit-desktop";
const ACCOUNT: &str = "kept";

/// The key for what the app keeps, made the first time.
fn key() -> Option<[u8; 32]> {
    static KEY: OnceLock<Option<[u8; 32]>> = OnceLock::new();
    *KEY.get_or_init(|| {
        use crate::vault::sealed;
        let read = || {
            let out = Command::new("/usr/bin/security").args(["find-generic-password", "-s", SERVICE, "-a", ACCOUNT, "-w"]).output().ok()?;
            Some((out.status.code(), sealed::unhex(String::from_utf8_lossy(&out.stdout).trim())))
        };
        match read()? {
            (Some(0), k) => k,
            // errSecItemNotFound. After any other error a new key would replace a good one.
            (Some(44), _) => {
                let k = sealed::new_key();
                // Through its input, because arguments are visible to other programs.
                let mut c = Command::new("/usr/bin/security").arg("-i").stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::null()).spawn().ok()?;
                c.stdin.take()?.write_all(format!("add-generic-password -U -s {SERVICE} -a {ACCOUNT} -w {}\n", sealed::hex(&k)).as_bytes()).ok()?;
                c.wait().ok()?;
                read()?.1.filter(|saved| *saved == k)
            }
            _ => None,
        }
    })
}
pub fn seal(plain: &[u8]) -> Option<Vec<u8>> {
    crate::vault::sealed::seal(&key()?, plain)
}
pub fn unseal(sealed: &[u8]) -> Option<Vec<u8>> {
    crate::vault::sealed::unseal(&key()?, sealed)
}

fn quiet(program: &str, args: &[&OsStr]) -> bool {
    Command::new(program).args(args).stdout(Stdio::null()).stderr(Stdio::null()).status().is_ok_and(|s| s.success())
}

/// Puts the app from a disk image in the place of this one. It opens once this program has ended.
pub fn replace(image: &Path, version: &str) -> Result<(), String> {
    let own = std::env::current_exe().ok().and_then(|p| p.ancestors().find(|a| a.extension().is_some_and(|e| e == "app")).map(Path::to_path_buf)).ok_or("not_here")?;
    let (folder, name) = own.parent().zip(own.file_name()).ok_or("not_here")?;
    let (work, os) = (image.parent().ok_or("not_here")?, OsStr::new);
    let disk = work.join("disk");
    std::fs::create_dir(&disk).map_err(|_| "not_saved")?;
    if !quiet("/usr/bin/hdiutil", &[os("attach"), os("-nobrowse"), os("-readonly"), os("-noautoopen"), os("-mountpoint"), disk.as_os_str(), image.as_os_str()]) {
        return Err("bad_file".into());
    }
    // Next to the old one, so that changing places is one step on one disk.
    let new = folder.join(format!(".Orbit-{version}.app"));
    let _ = std::fs::remove_dir_all(&new);
    let copied = quiet("/usr/bin/ditto", &[disk.join("Orbit.app").as_os_str(), new.as_os_str()]);
    let _ = quiet("/usr/bin/hdiutil", &[os("detach"), os("-force"), disk.as_os_str()]);
    let undo = |code: &str| {
        let _ = std::fs::remove_dir_all(&new);
        Err(code.to_string())
    };
    if !copied {
        return undo("not_saved"); // such as a folder that needs an administrator
    }
    let says = Command::new("/usr/bin/plutil").args(["-extract", "CFBundleShortVersionString", "raw"]).arg(new.join("Contents/Info.plist")).output();
    let right = says.is_ok_and(|o| String::from_utf8_lossy(&o.stdout).trim() == version);
    if !right || !quiet("/usr/bin/codesign", &[os("--verify"), os("--deep"), os("--strict"), new.as_os_str()]) {
        return undo("bad_file");
    }
    let old = work.join(name);
    // The old one may be on another disk than the folder for temporary files.
    let old = if std::fs::rename(&own, &old).is_ok() { old } else { folder.join(".Orbit-old.app") };
    if own.exists() {
        let _ = std::fs::remove_dir_all(&old);
        if std::fs::rename(&own, &old).is_err() {
            return undo("not_saved");
        }
    }
    if std::fs::rename(&new, &own).is_err() {
        let _ = std::fs::rename(&old, &own);
        return undo("not_saved");
    }
    const AFTER: &str = r#"while /bin/kill -0 "$1" 2>/dev/null; do /bin/sleep 0.2; done; /usr/bin/open "$2"; /bin/rm -rf "$3" "$4""#;
    let end = Command::new("/bin/sh").args(["-c", AFTER, "sh", &std::process::id().to_string()]).arg(&own).arg(&old).arg(work).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn();
    end.map(drop).map_err(|_| "not_started".into())
}

type Ref = *const c_void;
#[link(name = "ApplicationServices", kind = "framework")]
unsafe extern "C" {
    fn AXIsProcessTrustedWithOptions(options: Ref) -> u8;
    fn AXUIElementCreateSystemWide() -> Ref;
    fn AXUIElementSetMessagingTimeout(element: Ref, seconds: f32) -> i32;
    fn AXUIElementCopyAttributeValue(element: Ref, name: Ref, value: *mut Ref) -> i32;
    fn CFGetTypeID(of: Ref) -> usize;
    fn CFStringGetTypeID() -> usize;
    fn CFRelease(what: Ref);
}

/// An object of Core Foundation that is let go at the end.
struct Owned(Ref);
impl Drop for Owned {
    fn drop(&mut self) {
        if !self.0.is_null() {
            unsafe { CFRelease(self.0) }
        }
    }
}

fn attribute(of: &Owned, name: &NSString) -> Option<Owned> {
    let mut out = std::ptr::null();
    // NSString and CFString are the same object.
    let code = unsafe { AXUIElementCopyAttributeValue(of.0, (name as *const NSString).cast(), &mut out) };
    (code == 0 && !out.is_null()).then_some(Owned(out))
}

/// Whether macOS lets the app read selected text. With `ask` it shows where to allow it.
pub fn may_select(ask: bool) -> bool {
    let options = NSDictionary::from_slices(&[ns_string!("AXTrustedCheckOptionPrompt")], &[&*NSNumber::new_bool(ask)]);
    unsafe { AXIsProcessTrustedWithOptions(Retained::as_ptr(&options).cast()) != 0 }
}

/// The text that is selected in the app in front. Fields for passwords give none.
pub fn selection() -> Option<String> {
    if !may_select(false) {
        return None;
    }
    let all = Owned(unsafe { AXUIElementCreateSystemWide() });
    if all.0.is_null() {
        return None;
    }
    // An app that hangs must not hold up the window.
    unsafe { AXUIElementSetMessagingTimeout(all.0, 0.4) };
    let text = attribute(&attribute(&all, ns_string!("AXFocusedUIElement"))?, ns_string!("AXSelectedText"))?;
    if unsafe { CFGetTypeID(text.0) != CFStringGetTypeID() } {
        return None;
    }
    Some(unsafe { &*text.0.cast::<NSString>() }.to_string())
}

/// macOS's own tool holds the computer awake, and ends with this program.
#[derive(Default)]
pub struct Awake(Option<Child>);
impl Awake {
    pub fn set(&mut self, on: bool) {
        if on && self.0.as_mut().is_none_or(|c| c.try_wait().is_ok_and(|s| s.is_some())) {
            self.0 = Command::new("/usr/bin/caffeinate").args(["-i", "-w", &std::process::id().to_string()]).spawn().ok();
        } else if !on && let Some(mut c) = self.0.take() {
            let _ = c.kill();
            let _ = c.wait();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn battery_words() {
        assert_eq!(read_battery("Now drawing from 'Battery Power'\n -InternalBattery-0 (id=1)\t17%; discharging; 1:02 remaining"), Some((17, true)));
        assert_eq!(read_battery("Now drawing from 'AC Power'\n -InternalBattery-0 (id=1)\t100%; charged"), Some((100, false)));
        assert_eq!(read_battery("Now drawing from 'AC Power'\n"), None);
    }

    #[test]
    fn asks_the_system() {
        assert!(idle() < 60 * 60 * 24 * 365);
        let _ = battery();
        let mut a = Awake::default();
        a.set(true);
        assert!(a.0.is_some());
        a.set(false);
        assert!(a.0.is_none());
        assert!(terminals().iter().any(|t| t.id == "Terminal"));
    }

    #[test]
    fn reading_a_selection_without_permission_is_harmless() {
        // CI has not allowed it, and nothing must ask there.
        let _ = selection();
        assert!(!may_select(false) || selection().is_none_or(|t| t.len() < 1 << 20));
    }

    #[test]
    fn keeps_a_key_in_the_keychain() {
        // CI unlocks the login keychain. Without one, nothing is kept.
        if let Some(b) = seal(b"plan") {
            assert_eq!(unseal(&b).as_deref(), Some(&b"plan"[..]));
        }
    }
}
