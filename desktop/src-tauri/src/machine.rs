//! The computer itself: looks at it, keeps a day of history, sets the status bar, tells the fan
//! helper what is wanted and warns when something runs out.
use crate::{
    core::{Core, clock},
    helper,
    modules::{FanNow, Note, Press, fans},
    say,
    settings::{FanMode, Kind, Settings, Style},
    tray,
    words::Lang,
};
use orbit_care::{
    fans::{Gave, Want},
    helper::Request,
    sample::{self, History, Item, LOW_DISK, Pressure, Process, Snapshot},
};
use serde::Serialize;
use serde_json::{Value, json};
use std::{
    collections::HashSet,
    path::PathBuf,
    sync::{Arc, Condvar, Mutex, MutexGuard},
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager};

#[cfg(target_os = "macos")]
pub use orbit_care::mac::read::{Processes, Reader};
#[cfg(windows)]
pub use orbit_care::win::read::{Processes, Reader};

/// Nothing to read elsewhere.
#[cfg(not(any(target_os = "macos", windows)))]
mod none {
    use orbit_care::sample::{Process, Snapshot};
    #[derive(Default)]
    pub struct Reader;
    impl Reader {
        pub fn read(&mut self) -> Snapshot {
            Snapshot::default()
        }
        pub fn sensor_names(&self) -> Vec<String> {
            vec![]
        }
    }
    #[derive(Default)]
    pub struct Processes;
    impl Processes {
        pub fn read(&mut self) -> Vec<Process> {
            vec![]
        }
        pub fn names(&mut self) -> Vec<String> {
            vec![]
        }
    }
}
#[cfg(not(any(target_os = "macos", windows)))]
pub use none::{Processes, Reader};

/// What the status bar draws.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Readout {
    Line(String),
    Two(String, String),
}

/// What the owner chose, as the status bar shows it. None: only the icon.
pub fn readout(s: &Settings, now: &Snapshot, history: &History) -> Option<Readout> {
    if !s.on("monitor") || (s.bar.is_empty() && !s.bar_auto) {
        return None;
    }
    let items: Vec<Item> = if s.bar_auto { vec![sample::pick(&s.bar, now)] } else { s.bar.clone() };
    let out = match s.bar_style {
        Style::Compact => {
            let (top, bottom) = sample::columns(&items, now);
            if top.is_empty() {
                return None;
            }
            return Some(Readout::Two(top, bottom));
        }
        Style::Stacked => match sample::stack(&items, now) {
            Some((top, bottom)) => return Some(Readout::Two(top, bottom)),
            // One value has nothing to stand on.
            None => items.iter().find_map(|&i| sample::label(i, now)).unwrap_or_default(),
        },
        style => {
            let text = items.iter().filter_map(|&i| sample::label(i, now)).collect::<Vec<_>>().join("  ");
            let recent = history.recent.iter().rev().take(12).rev().map(|p| p.cpu);
            if style == Style::Graph && items.first() == Some(&Item::Cpu) { format!("{} {text}", sample::spark(recent)) } else { text }
        }
    };
    (!out.is_empty()).then_some(Readout::Line(out))
}

/// Every look with the values of now, for the page that chooses one. It is what the status bar
/// itself would get, so both show the same.
pub fn looks(s: &Settings, live: &Live) -> Value {
    let as_style = |bar_style| readout(&Settings { bar_style, ..s.clone() }, &live.now, &live.history);
    json!({ "text": as_style(Style::Text), "compact": as_style(Style::Compact), "graph": as_style(Style::Graph), "stacked": as_style(Style::Stacked) })
}

#[derive(Default)]
pub struct Live {
    pub now: Snapshot,
    pub history: History,
}

#[derive(Default)]
pub struct Machine {
    pub live: Mutex<Live>,
    pub processes: Mutex<Processes>,
    reader: Mutex<Option<Reader>>,
    kick: Mutex<bool>,
    bell: Condvar,
}

pub fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

impl Machine {
    pub fn kick(&self) {
        *lock(&self.kick) = true;
        self.bell.notify_all();
    }

    fn rest(&self, at_most: Duration) {
        let guard = lock(&self.kick);
        let mut guard = self.bell.wait_timeout_while(guard, at_most, |k| !*k).map_or_else(|e| e.into_inner().0, |r| r.0);
        *guard = false;
    }

    /// The memory and processor that each app takes, biggest first.
    pub fn top(&self) -> Vec<Process> {
        let mut all = sample::by_app(lock(&self.processes).read());
        all.sort_by_key(|p| std::cmp::Reverse(p.memory));
        all
    }

    pub fn sensors(&self) -> Vec<String> {
        lock(&self.reader).as_ref().map(Reader::sensor_names).unwrap_or_default()
    }

    pub fn view(&self) -> Value {
        let l = lock(&self.live);
        json!({ "now": l.now, "recent": l.history.recent, "day": l.history.minutes })
    }
}

/// How long to wait before the next look.
fn pause(s: &Settings, watched: bool, forced: bool) -> u64 {
    let wanted = if watched {
        s.bar_every.min(2)
    } else if s.on("monitor") && (!s.bar.is_empty() || s.bar_auto) {
        s.bar_every
    } else {
        30
    };
    // The helper gives the fans back when it hears nothing for ten seconds.
    if forced { wanted.min(3) } else { wanted }
}

/// Keeps the helper told. Says when it took the fans back and why.
#[derive(Default)]
struct Fans {
    sent: Want,
    /// When full burst ends.
    until: Option<i64>,
    /// After the helper took the fans back, the rules wait this long, or they would try again at once.
    rest: i64,
}

const REST: i64 = 300;

impl Fans {
    fn step(&mut self, core: &Core, machine: &Machine, ask: &dyn Fn(&Request) -> Result<orbit_care::helper::Reply, String>) -> Option<Gave> {
        let (set, on, works) = {
            let s = core.state();
            (s.settings.fan.clone(), s.settings.on("fans"), s.link["runs"].as_array().is_some_and(|r| !r.is_empty()))
        };
        let (on_battery, temp, free) = {
            let now = &lock(&machine.live).now;
            (now.battery.as_ref().is_some_and(|b| !b.plugged), now.cpu_temp, now.disk.as_ref().map(|d| d.free))
        };
        core.rule(temp, free, on_battery);
        let ruled = core.state().ruled.fan;
        let resting = set.mode == FanMode::Auto && clock() < self.rest;
        let mut mode = if on && !resting { fans::mode(&set, works, on_battery) } else { FanMode::Auto };
        // The fan rules of its own page come first.
        if on && !resting && mode == FanMode::Auto {
            mode = ruled.unwrap_or(FanMode::Auto);
        }
        let want = fans::want(&set, mode);
        if want == Want::Auto {
            self.until = None;
            // Said once: after that the helper has nothing of ours.
            if self.sent != Want::Auto && ask(&Request::Fan { want: Want::Auto, seconds: None }).is_ok() {
                self.sent = Want::Auto;
            }
            return None;
        }
        // Did it take them back by itself? Then macOS keeps them, and the owner is told.
        let status = ask(&Request::Status).ok()?;
        let back = status.want == Want::Auto && self.sent == want;
        let over = self.until.is_some_and(|u| clock() >= u);
        let gave = status.gave.filter(|g| back && !matches!(g, Gave::Silent));
        if over || gave.is_some() {
            if set.mode != FanMode::Auto {
                let mut s = core.state().settings.clone();
                s.fan.mode = FanMode::Auto;
                let _ = core.save(s);
            }
            let _ = ask(&Request::Fan { want: Want::Auto, seconds: None });
            (self.sent, self.until) = (Want::Auto, None);
            if gave.is_some_and(|g| g != Gave::Time) {
                self.rest = clock() + REST;
            }
            return gave.or(Some(Gave::Time));
        }
        let fresh = self.sent != want;
        if fresh {
            self.until = (mode == FanMode::Burst && set.burst_minutes > 0).then(|| clock() + i64::from(set.burst_minutes) * 60);
        }
        let seconds = self.until.map(|u| (u - clock()).max(0) as u64);
        if ask(&Request::Fan { want: want.clone(), seconds }).is_ok() {
            self.sent = want;
        }
        None
    }
}

/// What runs out, each at most once a day.
fn warnings(lang: Lang, s: &Snapshot, gave: Option<Gave>) -> Vec<Note> {
    let note = |id: &str, title: String, body: String, page: &'static str| Note { body, ..Note::new(Kind::Computer, id, title, Press::Window(page)) };
    let mut all = vec![];
    if let Some(d) = s.disk.as_ref().filter(|d| d.total > 0 && d.free < LOW_DISK) {
        all.push(note("disk", say!(lang, "The disk is almost full", "Disk hampir penuh"), say!(lang, "{free} left", "Sisa {free}", free = sample::bytes(d.free)), "clean"));
    }
    if s.mem.as_ref().is_some_and(|m| m.pressure == Pressure::Critical) {
        all.push(note("memory", say!(lang, "Memory is running out", "Memori hampir habis"), say!(lang, "See which apps use it", "Lihat aplikasi yang memakainya"), "mac"));
    }
    if let Some(h) = s.battery.as_ref().and_then(|b| b.health).filter(|&h| h > 0 && h < 80) {
        all.push(note("battery", say!(lang, "The battery has aged", "Baterai sudah menurun"), say!(lang, "It holds {h}% of what it did", "Kapasitasnya {h}% dari awal", h = h), "mac"));
    }
    match gave {
        Some(Gave::Hot) => all.push(note(
            "fan-hot",
            say!(lang, "The fan is with macOS again", "Kipas kembali diatur macOS"),
            say!(lang, "The processor got too hot for the chosen speed", "Prosesor terlalu panas untuk kecepatan itu"),
            "fans",
        )),
        Some(Gave::Refused | Gave::Blind) => {
            all.push(note("fan-refused", say!(lang, "The fan cannot be set", "Kipas tidak bisa diatur"), say!(lang, "macOS keeps control of it", "macOS tetap mengaturnya"), "fans"))
        }
        _ => {}
    }
    all
}

pub fn watch(app: AppHandle, core: Arc<Core>) {
    let machine = app.state::<Machine>();
    let file: Option<PathBuf> = app.path().app_config_dir().ok().map(|d| d.join("history.json"));
    if let Some(h) = file.as_ref().and_then(|f| std::fs::read(f).ok()).and_then(|b| serde_json::from_slice(&b).ok()) {
        lock(&machine.live).history = h;
    }
    let (mut saved, mut reported) = (0, 0);
    let mut told: HashSet<(String, i64)> = HashSet::new();
    let mut fan = Fans::default();
    loop {
        let (settings, looking) = {
            let s = core.state();
            (s.settings.clone(), s.looking)
        };
        let watched = looking || app.get_webview_window("main").is_some();
        let needed = cfg!(any(target_os = "macos", windows)) && (settings.on("monitor") || settings.on("fans"));
        if needed {
            let now = lock(&machine.reader).get_or_insert_with(Reader::default).read();
            {
                let mut l = lock(&machine.live);
                l.history.add(&now);
                l.now = now.clone();
            }
            let gave = fan.step(&core, &machine, &helper::ask);
            {
                let l = lock(&machine.live);
                let mut s = core.state();
                // The tray of Windows has no room for text: the values are one line in its tooltip.
                s.readout = if cfg!(windows) { readout(&Settings { bar_style: Style::Text, ..s.settings.clone() }, &l.now, &l.history) } else { readout(&s.settings, &l.now, &l.history) };
                let mode = s.settings.fan.mode;
                s.fan = l.now.fans.first().map(|f| FanNow { rpm: f.rpm, temp: l.now.cpu_temp, mode });
            }
            tray::update(&app, &core);
            if settings.on("monitor") {
                crate::freeram::watch(&app, &core, now.mem.as_ref().map_or(Pressure::Normal, |m| m.pressure));
            }
            if watched {
                let _ = app.emit("machine", machine.view());
            }
            if settings.on("notify") {
                for n in warnings(settings.lang, &now, gave) {
                    if told.insert((n.id.clone(), clock() / 86_400)) {
                        core.state().warned.push((clock(), n));
                    }
                }
            }
            let at = clock();
            if at - saved >= 300 {
                saved = at;
                if let Some(f) = &file
                    && let Ok(b) = serde_json::to_vec(&lock(&machine.live).history)
                {
                    let _ = f.parent().map(std::fs::create_dir_all);
                    let _ = std::fs::write(f, b);
                }
            }
            // So that the page Devices of Orbit knows too.
            if at - reported >= 60 && settings.on("monitor") {
                reported = at;
                let _ = core.local("care", report(&now, app.state::<crate::care::Care>().reclaimable()));
            }
        } else {
            let mut s = core.state();
            (s.readout, s.fan) = (None, None);
            drop(s);
            let _ = fan.step(&core, &machine, &helper::ask);
            tray::update(&app, &core);
        }
        // An announced quit happens on time.
        let soon = app.state::<crate::freeram::FreeRam>().pending();
        machine.rest(Duration::from_secs(pause(&settings, watched, fan.sent != Want::Auto || soon)));
    }
}

/// Numbers only: no names of files or programs leave the computer.
fn report(s: &Snapshot, reclaimable: Option<u64>) -> Value {
    json!({
        "temp_c": s.cpu_temp,
        "fan_rpm": s.fans.first().map(|f| f.rpm),
        "mem_pressure": s.mem.as_ref().map(|m| m.pressure),
        "reclaimable_bytes": reclaimable,
    })
}

/// Before the app ends: macOS gets the fans back at once instead of after the silence.
pub fn give_back() {
    let _ = helper::ask(&Request::Fan { want: Want::Auto, seconds: None });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::tests_support::core;
    use orbit_care::{
        helper::Reply,
        sample::{Cpu, Disk},
    };
    use std::cell::RefCell;

    #[test]
    fn the_status_bar_shows_what_was_chosen() {
        let now = Snapshot { cpu: Some(Cpu { total: 34.0, ..Default::default() }), disk: Some(Disk { total: 9, free: 1, ..Default::default() }), ..Default::default() };
        let mut s = Settings::default();
        let h = History::default();
        assert_eq!(readout(&s, &now, &h), None);
        s.bar = vec![Item::Cpu, Item::Fan];
        assert_eq!(readout(&s, &now, &h), Some(Readout::Line("CPU 34%".into())));
        s.bar_style = Style::Stacked;
        assert_eq!(readout(&s, &now, &h), Some(Readout::Line("CPU 34%".into())));
        s.bar = vec![Item::Disk, Item::Cpu];
        assert_eq!(readout(&s, &now, &h), Some(Readout::Two("D   1B".into(), "C  34%".into())));
        s.bar_auto = true;
        assert_eq!(readout(&s, &now, &h), Some(Readout::Line("1B free".into())));
        s.off = vec!["monitor".into()];
        assert_eq!(readout(&s, &now, &h), None);
    }

    #[test]
    fn a_hidden_window_looks_less_often_but_fans_are_kept_told() {
        let mut s = Settings::default();
        assert_eq!((pause(&s, false, false), pause(&s, true, false), pause(&s, false, true)), (30, 2, 3));
        s.bar = vec![Item::Cpu];
        s.bar_every = 5;
        assert_eq!((pause(&s, false, false), pause(&s, false, true)), (5, 3));
    }

    #[test]
    fn warnings_name_what_runs_out() {
        let s = Snapshot { disk: Some(Disk { total: 100, free: 1, ..Default::default() }), ..Default::default() };
        let ids = |g| warnings(Lang::En, &s, g).into_iter().map(|n| n.id).collect::<Vec<_>>();
        assert_eq!(ids(None), ["disk"]);
        assert_eq!(ids(Some(Gave::Hot)), ["disk", "fan-hot"]);
    }

    #[test]
    fn once_the_helper_took_the_fans_back_they_stay_back() {
        let c = core("fans");
        let machine = Machine::default();
        let mut set = Settings::default();
        set.fan.mode = FanMode::Manual;
        c.save(set).unwrap();
        let helper = RefCell::new(Reply { ok: true, ..Default::default() });
        let ask = |r: &Request| {
            if let Request::Fan { want, .. } = r {
                helper.borrow_mut().want = want.clone();
            }
            let h = helper.borrow();
            Ok(Reply { ok: true, want: h.want.clone(), gave: h.gave, ..Default::default() })
        };
        let mut f = Fans::default();
        assert_eq!(f.step(&c, &machine, &ask), None);
        assert_eq!(helper.borrow().want, Want::Manual { rpm: 3000 });
        (helper.borrow_mut().want, helper.borrow_mut().gave) = (Want::Auto, Some(Gave::Hot));
        assert_eq!(f.step(&c, &machine, &ask), Some(Gave::Hot));
        assert_eq!(c.state().settings.fan.mode, FanMode::Auto);
        assert_eq!(f.step(&c, &machine, &ask), None);
        assert_eq!(helper.borrow().want, Want::Auto);
        // A rule waits after that, and does not start again at once.
        let mut set = c.state().settings.clone();
        set.fan.agent = Some(FanMode::Cool);
        set.fan.battery = Some(FanMode::Cool);
        c.save(set).unwrap();
        lock(&machine.live).now.battery = Some(Default::default());
        assert_eq!(f.step(&c, &machine, &ask), None);
        assert_eq!(helper.borrow().want, Want::Auto);
        helper.borrow_mut().gave = None;
        // It was only quiet because the computer slept: told again.
        let mut set = c.state().settings.clone();
        set.fan.mode = FanMode::Burst;
        c.save(set).unwrap();
        f.step(&c, &machine, &ask);
        (helper.borrow_mut().want, helper.borrow_mut().gave) = (Want::Auto, Some(Gave::Silent));
        assert_eq!(f.step(&c, &machine, &ask), None);
        assert_eq!(helper.borrow().want, Want::Burst);
    }
}
