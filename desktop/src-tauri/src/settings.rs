//! What the owner chose on this computer. What comes from Orbit is in vault.rs.
use crate::{modules::MODULES, words::Lang};
use orbit_care::{fans, sample::Item};
use serde::{Deserialize, Serialize};
use std::{fs, path::Path};

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
#[serde(default)]
pub struct Settings {
    pub lang: Lang,
    pub theme: Theme,
    /// Empty: no key.
    pub hotkey: String,
    /// The key for the command bar. Empty: no key.
    pub command_key: String,
    /// Seconds without input after which titles are hidden. 0: never.
    pub hide_after: u64,
    pub off: Vec<String>,
    pub editor: String,
    pub terminal: String,
    /// Always in the Control Strip, or only while Orbit is in front.
    pub touch_always: bool,
    /// Keep the last Today and what waits, encrypted, when the app quits.
    pub keep: bool,
    /// The key for a new card brings the selected text along.
    pub selection: bool,
    /// What of the computer the status bar shows, in this order. Empty: only the icon.
    pub bar: Vec<Item>,
    pub bar_style: Style,
    /// One thing that matters now instead of all of them.
    pub bar_auto: bool,
    /// Keep the icon next to the values.
    pub bar_icon: bool,
    /// A dot beside the values, or in the icon, while something needs the owner.
    pub bar_needs: bool,
    /// Counts down to the next meeting.
    pub bar_meeting: bool,
    /// Seconds between two looks.
    pub bar_every: u64,
    pub fan: Fan,
    /// Folders that the search for doubles looks in, under the home folder.
    pub doubles_in: Vec<String>,
    /// The tabs of the popover that are shown, in this order. The first one opens.
    pub tabs: Vec<Tab>,
    pub rules: Vec<Rule>,
    /// Widgets of the Mac tab that are not shown.
    pub hidden_tiles: Vec<String>,
    pub notify: Notify,
    /// The dropdown stays made after it closes, so that it opens at once. It costs the memory of a page.
    pub keep_ready: bool,
    /// Closes listed apps by itself when memory stays short. Off until the owner turns it on.
    pub ram: AutoRam,
    /// While it is kept awake for a run, also with the lid closed. Needs the helper.
    pub lid: bool,
    /// The lid may stay closed on battery too, not only on power.
    pub lid_battery: bool,
    /// On power, the lid may be closed with no run too, so that one can be started from away.
    pub lid_ready: bool,
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Debug, Default)]
#[serde(rename_all = "lowercase")]
pub enum RamLevel {
    #[default]
    Warning,
    Critical,
}

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
#[serde(default)]
pub struct AutoRam {
    pub on: bool,
    /// The only apps it may quit.
    pub apps: Vec<String>,
    pub level: RamLevel,
    pub after_minutes: u32,
    pub cooldown_minutes: u32,
    pub per_day: u8,
    /// Full hours in which it may act.
    pub from: u8,
    pub to: u8,
}

pub const COOLDOWNS: [u32; 3] = [15, 30, 60];
pub const PER_DAY: [u8; 3] = [1, 3, 5];

impl Default for AutoRam {
    fn default() -> Self {
        AutoRam { on: false, apps: vec![], level: RamLevel::Warning, after_minutes: 2, cooldown_minutes: 30, per_day: 3, from: 9, to: 22 }
    }
}

/// What a notification is about. Each kind has its own switch.
#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Hash, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Meeting,
    Approval,
    Ask,
    /// A run that ended.
    Run,
    /// Something in Orbit is broken.
    Alert,
    Renewal,
    Focus,
    /// The computer itself.
    Computer,
    /// The app and Orbit Link.
    App,
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Delivery {
    /// Cards of our own, while macOS says that no Focus is on.
    Cards,
    System,
}

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
#[serde(default)]
pub struct Notify {
    pub delivery: Delivery,
    pub off: Vec<Kind>,
    /// Minutes before a meeting.
    pub meeting_lead: i64,
    pub quiet: Quiet,
    /// Off: only what kind of thing it is.
    pub names: bool,
    pub sound: bool,
}

/// Full hours. From 22 to 7 goes over midnight.
#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Debug)]
#[serde(default)]
pub struct Quiet {
    pub on: bool,
    pub from: u8,
    pub to: u8,
    /// Meetings come through.
    #[serde(rename = "meetings_through")]
    pub meetings: bool,
}

pub const LEADS: [i64; 4] = [1, 5, 10, 15];

impl Default for Quiet {
    fn default() -> Self {
        Quiet { on: true, from: 22, to: 7, meetings: true }
    }
}

impl Default for Notify {
    fn default() -> Self {
        Notify { delivery: Delivery::Cards, off: vec![], meeting_lead: 10, quiet: Quiet::default(), names: true, sound: false }
    }
}

impl Quiet {
    /// `minute` is the minute of the day here. The same hour twice is no time at all.
    pub fn holds(&self, minute: i64) -> bool {
        let (from, to) = (i64::from(self.from) * 60, i64::from(self.to) * 60);
        self.on && if from <= to { (from..to).contains(&minute) } else { minute >= from || minute < to }
    }
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Tab {
    Mac,
    Today,
    Hub,
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum When {
    Agent,
    Battery,
    Hot,
    Disk,
    Meeting,
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Then {
    Quiet,
    Balanced,
    Cool,
    Awake,
    Hush,
    Tell,
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Debug)]
pub struct Rule {
    pub when: When,
    pub then: Then,
    pub on: bool,
}

pub const RULES: usize = 20;
pub const TILES: [&str; 5] = ["readings", "memory", "network", "disk", "fan"];

pub const TABS: [Tab; 3] = [Tab::Mac, Tab::Today, Tab::Hub];

impl Tab {
    pub fn id(self) -> &'static str {
        match self {
            Tab::Mac => "mac",
            Tab::Today => "today",
            Tab::Hub => "hub",
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Debug, Default)]
#[serde(rename_all = "lowercase")]
pub enum Style {
    #[default]
    Text,
    Compact,
    Graph,
    /// The first two values above each other, in a fixed width.
    Stacked,
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Debug, Default)]
#[serde(rename_all = "lowercase")]
pub enum FanMode {
    #[default]
    Auto,
    Manual,
    Burst,
    Quiet,
    Balanced,
    Cool,
    Custom,
}

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
#[serde(default)]
pub struct Fan {
    pub mode: FanMode,
    pub rpm: u32,
    pub custom: fans::Curve,
    /// How long full burst runs. 0: until it is turned off.
    pub burst_minutes: u32,
    /// Used while macOS would decide: while an agent works here, and on battery.
    pub agent: Option<FanMode>,
    pub battery: Option<FanMode>,
}

impl Default for Fan {
    fn default() -> Self {
        Fan { mode: FanMode::Auto, rpm: 3000, custom: fans::preset("balanced").unwrap_or_default(), burst_minutes: 10, agent: None, battery: None }
    }
}

pub const EVERY: [u64; 3] = [1, 2, 5];
pub const BURST: [u32; 4] = [10, 30, 60, 0];
pub const DOUBLES: [&str; 5] = ["Downloads", "Documents", "Desktop", "Pictures", "Movies"];

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Theme {
    System,
    Dark,
    Light,
}

pub const HOTKEYS: [&str; 4] = ["Ctrl+Alt+O", "Ctrl+Alt+Space", "CmdOrCtrl+Shift+Space", ""];
pub const COMMAND_KEYS: [&str; 4] = ["Ctrl+Alt+K", "Ctrl+Alt+P", "CmdOrCtrl+Shift+K", ""];
pub const HIDE: [u64; 5] = [60, 300, 900, 1800, 0];

impl Default for Settings {
    fn default() -> Self {
        Settings {
            lang: Lang::En,
            theme: Theme::System,
            hotkey: HOTKEYS[0].into(),
            command_key: COMMAND_KEYS[0].into(),
            hide_after: 300,
            off: vec![],
            editor: String::new(),
            terminal: String::new(),
            touch_always: true,
            keep: true,
            selection: false,
            bar: vec![],
            bar_style: Style::Text,
            bar_auto: false,
            bar_icon: false,
            bar_needs: true,
            bar_meeting: true,
            bar_every: 2,
            fan: Fan::default(),
            doubles_in: vec!["Downloads".into()],
            tabs: TABS.to_vec(),
            rules: vec![],
            hidden_tiles: vec![],
            notify: Notify::default(),
            keep_ready: true,
            lid: false, lid_battery: false, lid_ready: false, ram: AutoRam::default(),
        }
    }
}

impl Settings {
    /// A file that is missing or damaged gives the defaults: the app has to start.
    pub fn load(file: &Path) -> Self {
        let mut s = fs::read(file).ok().and_then(|b| serde_json::from_slice::<Self>(&b).ok()).unwrap_or_default().tidy();
        // Full burst does not come back by itself after a start.
        if s.fan.mode == FanMode::Burst {
            s.fan.mode = FanMode::Auto;
        }
        s
    }

    pub fn save(&self, file: &Path) -> std::io::Result<()> {
        if let Some(dir) = file.parent() {
            fs::create_dir_all(dir)?;
        }
        let new = file.with_extension("new");
        fs::write(&new, serde_json::to_vec_pretty(self)?)?;
        fs::rename(new, file)
    }

    /// Only values that exist.
    pub fn tidy(mut self) -> Self {
        let d = Self::default();
        if !HOTKEYS.contains(&self.hotkey.as_str()) {
            self.hotkey = d.hotkey;
        }
        if !COMMAND_KEYS.contains(&self.command_key.as_str()) {
            self.command_key = d.command_key;
        }
        if !HIDE.contains(&self.hide_after) {
            self.hide_after = d.hide_after;
        }
        let mut seen = vec![];
        self.bar.retain(|i| {
            !seen.contains(i) && {
                seen.push(*i);
                true
            }
        });
        if !EVERY.contains(&self.bar_every) {
            self.bar_every = d.bar_every;
        }
        if !BURST.contains(&self.fan.burst_minutes) {
            self.fan.burst_minutes = d.fan.burst_minutes;
        }
        self.fan.rpm = self.fan.rpm.min(20_000);
        if !fans::sound(&self.fan.custom) {
            self.fan.custom = d.fan.custom.clone();
        }
        self.doubles_in.retain(|f| DOUBLES.contains(&f.as_str()));
        self.doubles_in.sort();
        self.doubles_in.dedup();
        self.rules.truncate(RULES);
        self.hidden_tiles.retain(|t| TILES.contains(&t.as_str()));
        self.hidden_tiles.sort();
        self.hidden_tiles.dedup();
        if !LEADS.contains(&self.notify.meeting_lead) {
            self.notify.meeting_lead = d.notify.meeting_lead;
        }
        if self.notify.quiet.from > 23 || self.notify.quiet.to > 23 {
            (self.notify.quiet.from, self.notify.quiet.to) = (d.notify.quiet.from, d.notify.quiet.to);
        }
        let mut kinds = vec![];
        self.notify.off.retain(|k| {
            !kinds.contains(k) && {
                kinds.push(*k);
                true
            }
        });
        let mut had = vec![];
        self.tabs.retain(|t| {
            !had.contains(t) && {
                had.push(*t);
                true
            }
        });
        // Today and Hub are not both gone: the popover needs one that every computer has.
        if !self.tabs.iter().any(|t| *t != Tab::Mac) {
            self.tabs.push(Tab::Today);
        }
        let ram = AutoRam::default();
        self.ram.apps.sort();
        self.ram.apps.dedup();
        self.ram.apps.retain(|a| crate::freeram::offered(a));
        self.ram.apps.truncate(40);
        self.ram.after_minutes = ram.after_minutes;
        if !COOLDOWNS.contains(&self.ram.cooldown_minutes) {
            self.ram.cooldown_minutes = ram.cooldown_minutes;
        }
        if !PER_DAY.contains(&self.ram.per_day) {
            self.ram.per_day = ram.per_day;
        }
        if self.ram.from >= self.ram.to || self.ram.to > 24 {
            (self.ram.from, self.ram.to) = (ram.from, ram.to);
        }
        self.off.retain(|id| MODULES.iter().any(|m| m.id == id));
        self.off.sort();
        self.off.dedup();
        self
    }

    pub fn on(&self, module: &str) -> bool {
        !self.off.iter().any(|m| m == module)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_tab_that_every_computer_has_stays() {
        let t = |tabs: Vec<Tab>| Settings { tabs, ..Default::default() }.tidy().tabs;
        assert_eq!(t(vec![Tab::Hub, Tab::Mac, Tab::Hub]), [Tab::Hub, Tab::Mac]);
        assert_eq!(t(vec![Tab::Mac]), [Tab::Mac, Tab::Today]);
        assert_eq!(t(vec![]), [Tab::Today]);
    }

    #[test]
    fn quiet_hours_go_over_midnight() {
        let q = Quiet::default();
        let at = |h: i64, m: i64| q.holds(h * 60 + m);
        assert_eq!([at(21, 59), at(22, 0), at(0, 0), at(6, 59), at(7, 0)], [false, true, true, true, false]);
        let day = Quiet { from: 12, to: 13, ..q };
        assert_eq!([day.holds(11 * 60), day.holds(12 * 60 + 30), day.holds(13 * 60)], [false, true, false]);
        assert!(!Quiet { from: 9, to: 9, ..q }.holds(9 * 60) && !Quiet { on: false, ..q }.holds(0));
        let n = Notify { meeting_lead: 7, off: vec![Kind::Run, Kind::Run], quiet: Quiet { from: 40, ..q }, ..Default::default() };
        let n = Settings { notify: n, ..Default::default() }.tidy().notify;
        assert_eq!((n.meeting_lead, n.off, n.quiet), (10, vec![Kind::Run], q));
        // A file from before there were any of these.
        let old: Settings = serde_json::from_str(r#"{"bar_style":"compact"}"#).unwrap();
        assert_eq!((old.notify, old.bar_needs, old.bar_style), (Notify::default(), true, Style::Compact));
    }

    #[test]
    fn survives_a_bad_file() {
        let dir = std::env::temp_dir().join(format!("orbit-settings-{}", std::process::id()));
        let file = dir.join("settings.json");
        assert_eq!(Settings::load(&file), Settings::default());
        let s = Settings { off: vec!["hub".into()], hide_after: 60, ..Default::default() };
        s.save(&file).unwrap();
        assert_eq!(Settings::load(&file), s);
        fs::write(&file, r#"{"hotkey":"A","hide_after":7,"off":["nothing","hub","hub"]}"#).unwrap();
        let s = Settings::load(&file);
        assert_eq!((s.hotkey.as_str(), s.hide_after, s.off), (HOTKEYS[0], 300, vec!["hub".to_string()]));
        fs::write(&file, "{").unwrap();
        assert_eq!(Settings::load(&file), Settings::default());
        fs::remove_dir_all(dir).unwrap();
    }
}
