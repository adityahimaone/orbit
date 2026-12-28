use super::Program;
use block2::RcBlock;
use objc2::rc::Retained;
use objc2_foundation::{NSError, NSString};
use objc2_local_authentication::{LAContext, LAPolicy};
use std::{
    path::Path,
    process::{Child, Command, Stdio},
    sync::mpsc,
};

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

pub fn start_link() -> Result<(), String> {
    let file = std::env::home_dir().unwrap_or_default().join(format!("Library/LaunchAgents/{LABEL}.plist"));
    if !file.exists() {
        return Err("not_installed".into());
    }
    let domain = format!("gui/{}", unsafe { getuid() });
    let run = |args: &[&str]| Command::new("/bin/launchctl").args(args).stdout(Stdio::null()).stderr(Stdio::null()).status().is_ok_and(|s| s.success());
    // Loaded but not running, or not loaded at all.
    if run(&["kickstart", &format!("{domain}/{LABEL}")]) || run(&["bootstrap", &domain, &file.to_string_lossy()]) { Ok(()) } else { Err("not_started".into()) }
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
}
