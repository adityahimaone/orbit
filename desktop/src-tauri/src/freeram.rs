//! Memory comes back when an app quits. By hand the owner picks which. The automatic way only
//! touches apps the owner listed, only asks them to quit, and says so thirty seconds before.
use crate::{
    core::{Core, clock},
    machine::{Machine, Reader, lock},
    modules::{Key, Look, Note, Press},
    notes, os, say,
    settings::{AutoRam, Kind, RamLevel},
};
use orbit_care::sample::Pressure;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    path::PathBuf,
    process::Command,
    sync::{Arc, Mutex},
    time::Duration,
};
use tauri::{AppHandle, Manager, State};

/// Never asked to quit: Orbit, the file browser, and what runs other work.
const NEVER: [&str; 17] = ["orbit", "orbit-link", "finder", "explorer", "terminal", "iterm2", "warp", "ghostty", "kitty", "alacritty", "wezterm", "wezterm-gui", "windowsterminal", "cmd", "powershell", "pwsh", "herdr"];
/// May be in a call, so never quit by itself.
const CALLS: [&str; 10] = ["zoom", "zoom.us", "microsoft teams", "msteams", "ms-teams", "facetime", "discord", "slack", "webex", "skype"];
/// Seconds between the notification and the quit.
const WARNING: i64 = 30;
/// How long an app gets to close before it counts as waiting for the owner.
const PATIENCE: u64 = 20;
const KEPT: usize = 50;

pub fn offered(name: &str) -> bool {
    !NEVER.contains(&name.to_lowercase().as_str()) && !name.contains(['"', '\\'])
}

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
pub struct Entry {
    pub at: i64,
    pub auto: bool,
    pub apps: Vec<String>,
    /// Still open after they were asked: most likely a question about unsaved work.
    pub still: Vec<String>,
    /// Memory in use, measured before and five seconds after. None: it could not be read.
    pub before: Option<u64>,
    pub after: Option<u64>,
    /// What "open again" starts. Only kept on this computer.
    #[serde(default)]
    paths: Vec<(String, String)>,
}

#[derive(Default)]
pub struct FreeRam {
    history: Mutex<Vec<Entry>>,
    auto: Mutex<Auto>,
    busy: Mutex<()>,
}

#[derive(Default, Debug)]
pub struct Auto {
    high_since: Option<i64>,
    /// The last time it acted or was told not to.
    last: i64,
    day: (i64, u8),
    /// When it quits, and what.
    pending: Option<(i64, Vec<String>)>,
}

#[derive(PartialEq, Debug)]
pub enum Step {
    Wait,
    Announce(Vec<String>),
    Quit(Vec<String>),
}

pub struct Seen<'a> {
    pub now: i64,
    /// Seconds to add for the clock here.
    pub zone: i64,
    pub pressure: Pressure,
    pub running: &'a [String],
    /// The app in front. None: unknown, and then nothing is quit.
    pub front: Option<&'a str>,
    pub meeting: bool,
}

impl Auto {
    pub fn step(&mut self, set: &AutoRam, l: &Seen) -> Step {
        let level = match set.level {
            RamLevel::Warning => Pressure::Warning,
            RamLevel::Critical => Pressure::Critical,
        };
        if !set.on || l.pressure < level {
            (self.high_since, self.pending) = (None, None);
            return Step::Wait;
        }
        let since = *self.high_since.get_or_insert(l.now);
        let local = l.now + l.zone;
        let (day, hour) = (local.div_euclid(86_400), local.rem_euclid(86_400) / 3600);
        if self.day.0 != day {
            self.day = (day, 0);
        }
        let targets = |from: &[String]| -> Vec<String> {
            let Some(front) = l.front else { return vec![] };
            from.iter()
                .filter(|a| l.running.contains(a) && a.as_str() != front && offered(a) && !CALLS.contains(&a.to_lowercase().as_str()))
                .cloned()
                .collect()
        };
        if let Some((due, apps)) = self.pending.clone() {
            if l.meeting {
                self.pending = None;
            } else if l.now >= due {
                self.pending = None;
                let apps = targets(&apps);
                if !apps.is_empty() {
                    (self.last, self.day.1) = (l.now, self.day.1 + 1);
                    return Step::Quit(apps);
                }
            }
            return Step::Wait;
        }
        let hours = (i64::from(set.from)..i64::from(set.to)).contains(&hour);
        if hours && !l.meeting && l.now - since >= i64::from(set.after_minutes) * 60 && l.now - self.last >= i64::from(set.cooldown_minutes) * 60 && self.day.1 < set.per_day {
            let apps = targets(&set.apps);
            if !apps.is_empty() {
                self.pending = Some((l.now + WARNING, apps.clone()));
                return Step::Announce(apps);
            }
        }
        Step::Wait
    }

    /// The owner said no. It stays quiet for the cooldown.
    pub fn cancel(&mut self, now: i64) {
        self.pending = None;
        self.last = now;
    }
}

impl FreeRam {
    pub fn load(file: &std::path::Path) -> Self {
        let history = std::fs::read(file).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        FreeRam { history: Mutex::new(history), ..Default::default() }
    }

    pub fn cancel(&self) {
        lock(&self.auto).cancel(clock());
    }

    pub fn pending(&self) -> bool {
        lock(&self.auto).pending.is_some()
    }

    fn record(&self, app: &AppHandle, entry: Entry) {
        let mut h = lock(&self.history);
        h.insert(0, entry);
        h.truncate(KEPT);
        if let (Ok(dir), Ok(b)) = (app.path().app_config_dir(), serde_json::to_vec(&*h)) {
            let _ = std::fs::create_dir_all(&dir);
            let _ = std::fs::write(dir.join("ram.json"), b);
        }
    }
}

#[allow(clippy::default_constructed_unit_structs)] // Only Linux has a unit reader.
fn used() -> Option<u64> {
    Reader::default().read().mem.map(|m| m.used)
}

fn running(machine: &Machine) -> Vec<String> {
    machine.top().into_iter().filter_map(|p| p.app).collect()
}

#[cfg(windows)]
fn front(_machine: &Machine) -> Option<String> {
    orbit_care::win::read::front()
}

/// `lsappinfo` names the process in front, and the list of processes says which app it is.
#[cfg(not(windows))]
fn front(machine: &Machine) -> Option<String> {
    let run = |args: &[&str]| Command::new("/usr/bin/lsappinfo").args(args).output().ok().map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string());
    let asn = run(&["front"])?;
    let pid: i32 = run(&["info", "-only", "pid", &asn])?.rsplit('=').next()?.trim().parse().ok()?;
    lock(&machine.processes).read().into_iter().find(|p| p.pid == pid)?.app
}

#[cfg(windows)]
fn path_of(name: &str) -> Option<String> {
    orbit_care::win::read::path_of(name)
}

/// macOS opens an app by its name.
#[cfg(not(windows))]
fn path_of(name: &str) -> Option<String> {
    Some(name.to_string())
}

/// Asks each app to quit, waits for them, and measures.
fn quit(app: &AppHandle, names: Vec<String>, auto: bool) -> Entry {
    let machine = app.state::<Machine>();
    let before = used();
    let paths: Vec<_> = names.iter().filter_map(|n| Some((n.clone(), path_of(n)?))).collect();
    for name in &names {
        let _ = crate::care::quit(name);
    }
    let mut still = names.clone();
    for _ in 0..PATIENCE {
        std::thread::sleep(Duration::from_secs(1));
        let open = running(&machine);
        still.retain(|n| open.contains(n));
        if still.is_empty() {
            break;
        }
    }
    std::thread::sleep(Duration::from_secs(5));
    let entry = Entry { at: clock(), auto, apps: names, still, before, after: used(), paths };
    app.state::<FreeRam>().record(app, entry.clone());
    entry
}

/// One look of the automatic way, from the loop that reads the computer.
pub fn watch(app: &AppHandle, core: &Arc<Core>, pressure: Pressure) {
    let ram = app.state::<FreeRam>();
    let machine = app.state::<Machine>();
    let (set, lang, meeting, now) = {
        let s = core.state();
        let now = clock();
        let meeting = s.snapshot.as_ref().and_then(|x| x.today.as_ref()).is_some_and(|t| t.events.iter().any(|e| e.from <= now && now < e.to));
        (s.settings.ram.clone(), s.settings.lang, meeting, now)
    };
    // The list of apps is only read when there is something to decide.
    let high = set.on && pressure > Pressure::Normal;
    let (open, in_front) = if high { (running(&machine), front(&machine)) } else { (vec![], None) };
    let step = lock(&ram.auto).step(&set, &Seen { now, zone: os::zone(now), pressure, running: &open, front: in_front.as_deref(), meeting });
    match step {
        Step::Wait => {}
        Step::Announce(apps) => {
            let plain = say!(lang, "Orbit closes apps in 30 seconds", "Orbit menutup aplikasi dalam 30 detik");
            let note = Note {
                body: apps.join(", "),
                keys: vec![Key::new(say!(lang, "Cancel", "Batal"), Look::Main, Press::RamCancel)],
                until: Some(now + WARNING),
                ..Note::new(Kind::Computer, format!("ram:{now}"), plain, Press::Window("mac"))
            };
            notes::now(app, core, note);
        }
        Step::Quit(apps) => {
            let app = app.clone();
            std::thread::spawn(move || {
                let ram = app.state::<FreeRam>();
                let _one = lock(&ram.busy);
                quit(&app, apps, true);
            });
        }
    }
}

type Kept<'a> = State<'a, Arc<Core>>;
type Res<T = ()> = Result<T, String>;

fn may(core: &Core) -> Res {
    if !cfg!(any(target_os = "macos", windows)) {
        return Err("not_here".into());
    }
    if core.state().settings.on("monitor") { Ok(()) } else { Err("module_off".into()) }
}

#[tauri::command(async)]
pub fn ram_about(core: Kept, machine: State<Machine>, ram: State<FreeRam>) -> Res<Value> {
    may(&core)?;
    let apps: Vec<Value> = machine.top().into_iter().filter(|p| p.app.as_deref().is_some_and(offered)).take(12).map(|p| json!({ "name": p.app, "memory": p.memory })).collect();
    let mem = lock(&machine.live).now.mem.clone();
    let pending = lock(&ram.auto).pending.clone().map(|(due, apps)| json!({ "in": (due - clock()).max(0), "apps": apps }));
    let history: Vec<Value> = lock(&ram.history).iter().take(10).map(|e| json!({ "at": e.at, "auto": e.auto, "apps": e.apps, "still": e.still, "before": e.before, "after": e.after })).collect();
    Ok(json!({ "mem": mem, "apps": apps, "pending": pending, "history": history }))
}

#[tauri::command(async)]
pub fn ram_free(app: AppHandle, core: Kept, machine: State<Machine>, ram: State<FreeRam>, names: Vec<String>) -> Res<Entry> {
    may(&core)?;
    let open = running(&machine);
    if names.is_empty() || !names.iter().all(|n| open.contains(n) && offered(n)) {
        return Err("not_offered".into());
    }
    let _one = ram.busy.try_lock().map_err(|_| "busy")?;
    Ok(quit(&app, names, false))
}

/// Ends an app that did not close when asked. Unsaved work in it is lost, so the page asks twice.
#[tauri::command(async)]
pub fn ram_force(core: Kept, machine: State<Machine>, ram: State<FreeRam>, name: String) -> Res {
    may(&core)?;
    if !lock(&ram.history).first().is_some_and(|e| !e.auto && e.still.contains(&name)) || !offered(&name) {
        return Err("not_offered".into());
    }
    let pids: Vec<String> = lock(&machine.processes).read().into_iter().filter(|p| p.app.as_deref() == Some(name.as_str())).map(|p| p.pid.to_string()).collect();
    if pids.is_empty() {
        return Ok(());
    }
    let done = if cfg!(windows) {
        Command::new("taskkill").arg("/F").args(pids.iter().flat_map(|p| ["/PID", p])).status()
    } else {
        Command::new("/bin/kill").arg("-9").args(&pids).status()
    };
    if done.is_ok_and(|s| s.success()) { Ok(()) } else { Err("refused".into()) }
}

/// Opens an app again that was quit from here.
#[tauri::command(async)]
pub fn ram_again(core: Kept, ram: State<FreeRam>, name: String) -> Res {
    may(&core)?;
    let path: Option<PathBuf> = lock(&ram.history).iter().flat_map(|e| &e.paths).find(|p| p.0 == name).map(|p| p.1.clone().into());
    let path = path.ok_or("not_offered")?;
    let done = if cfg!(windows) { Command::new(path).spawn().map(drop) } else { Command::new("/usr/bin/open").arg("-a").arg(path).spawn().map(drop) };
    done.map_err(|_| "not_started".into())
}

#[tauri::command]
pub fn ram_cancel(ram: State<FreeRam>) {
    ram.cancel();
}

#[cfg(test)]
mod tests {
    use super::*;

    fn apps(all: &[&str]) -> Vec<String> {
        all.iter().map(|a| a.to_string()).collect()
    }

    fn set() -> AutoRam {
        AutoRam { on: true, apps: apps(&["Chrome", "Slack", "Code", "Terminal"]), ..Default::default() }
    }

    #[test]
    fn it_waits_warns_and_only_then_quits_what_was_listed() {
        let (mut a, set) = (Auto::default(), set());
        let open = apps(&["Chrome", "Slack", "Code", "Terminal", "Figma"]);
        // Ten in the morning.
        let at = |s: i64| Seen { now: 10 * 3600 + s, zone: 0, pressure: Pressure::Warning, running: &open, front: Some("Code"), meeting: false };
        assert_eq!(a.step(&set, &at(0)), Step::Wait);
        assert_eq!(a.step(&set, &at(119)), Step::Wait);
        // Not the one in front, not a call app, not a terminal, not what was never listed.
        assert_eq!(a.step(&set, &at(120)), Step::Announce(apps(&["Chrome"])));
        assert_eq!(a.step(&set, &at(140)), Step::Wait);
        assert_eq!(a.step(&set, &at(150)), Step::Quit(apps(&["Chrome"])));
        // Then the cooldown.
        assert_eq!(a.step(&set, &at(600)), Step::Wait);
        assert_eq!(a.step(&set, &at(150 + 1800)), Step::Announce(apps(&["Chrome"])));
        a.cancel(at(150 + 1810).now);
        assert_eq!(a.step(&set, &at(150 + 1840)), Step::Wait);
    }

    #[test]
    fn it_does_nothing_off_hours_in_a_meeting_or_without_knowing_what_is_in_front() {
        let open = apps(&["Chrome"]);
        let run = |hour: i64, front, meeting, set: AutoRam| {
            let mut a = Auto::default();
            let at = |s: i64| Seen { now: hour * 3600 + s, zone: 0, pressure: Pressure::Critical, running: &open, front, meeting };
            a.step(&set, &at(0));
            a.step(&set, &at(200))
        };
        assert_eq!(run(10, Some("Finder"), false, set()), Step::Announce(apps(&["Chrome"])));
        assert_eq!(run(23, Some("Finder"), false, set()), Step::Wait);
        assert_eq!(run(10, Some("Finder"), true, set()), Step::Wait);
        assert_eq!(run(10, None, false, set()), Step::Wait);
        assert_eq!(run(10, Some("Finder"), false, AutoRam { on: false, ..set() }), Step::Wait);
        assert_eq!(run(10, Some("Finder"), false, AutoRam { per_day: 0, ..set() }), Step::Wait);
    }
}
