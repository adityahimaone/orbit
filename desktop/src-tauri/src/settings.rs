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
            bar_every: 2,
            fan: Fan::default(),
            doubles_in: vec!["Downloads".into()],
            tabs: TABS.to_vec(),
            rules: vec![],
            hidden_tiles: vec![],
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
