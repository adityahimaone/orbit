//! What the owner chose on this computer. What comes from Orbit is in vault.rs.
use crate::{modules::MODULES, words::Lang};
use serde::{Deserialize, Serialize};
use std::{fs, path::Path};

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
#[serde(default)]
pub struct Settings {
    pub lang: Lang,
    pub theme: Theme,
    /// Empty: no key.
    pub hotkey: String,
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
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Theme {
    System,
    Dark,
    Light,
}

pub const HOTKEYS: [&str; 4] = ["Ctrl+Alt+O", "Ctrl+Alt+Space", "CmdOrCtrl+Shift+Space", ""];
pub const HIDE: [u64; 5] = [60, 300, 900, 1800, 0];

impl Default for Settings {
    fn default() -> Self {
        Settings {
            lang: Lang::En,
            theme: Theme::System,
            hotkey: HOTKEYS[0].into(),
            hide_after: 300,
            off: vec![],
            editor: String::new(),
            terminal: String::new(),
            touch_always: true,
            keep: true,
            selection: false,
        }
    }
}

impl Settings {
    /// A file that is missing or damaged gives the defaults: the app has to start.
    pub fn load(file: &Path) -> Self {
        fs::read(file).ok().and_then(|b| serde_json::from_slice::<Self>(&b).ok()).unwrap_or_default().tidy()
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
        if !HIDE.contains(&self.hide_after) {
            self.hide_after = d.hide_after;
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
