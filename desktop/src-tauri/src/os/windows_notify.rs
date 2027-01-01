//! Notifications with buttons on Windows. The installer registers the name they come from.
use crate::{modules::Note, press, settings::Kind};
use std::sync::OnceLock;
use tauri::AppHandle;
use tauri_winrt_notification::{Scenario, Toast};
use windows::{
    UI::Notifications::{NotificationSetting, ToastNotificationManager},
    core::HSTRING,
};

/// The name they come from.
static FROM: OnceLock<String> = OnceLock::new();

pub fn ready(app: &AppHandle, _on: bool) {
    FROM.get_or_init(|| if cfg!(debug_assertions) { Toast::POWERSHELL_APP_ID.to_string() } else { app.config().identifier.clone() });
}

/// Whether Windows shows them.
pub fn permission() -> &'static str {
    let Some(from) = FROM.get() else { return "unknown" };
    match ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(from)).and_then(|n| n.Setting()) {
        Ok(NotificationSetting::Enabled) => "granted",
        Ok(NotificationSetting::DisabledForApplication) => "app_off",
        Ok(NotificationSetting::DisabledForUser) => "user_off",
        Ok(NotificationSetting::DisabledByGroupPolicy) => "policy_off",
        Ok(NotificationSetting::DisabledByManifest) => "denied",
        // Also before the first one was ever shown.
        _ => "unknown",
    }
}

/// `show` says at once whether Windows took it.
pub fn failed() -> Vec<(String, String)> {
    vec![]
}

pub fn post(app: &AppHandle, note: Note, sound: bool) -> Result<(), String> {
    ready(app, true);
    let from = FROM.get().map_or(Toast::POWERSHELL_APP_ID, String::as_str);
    let mut t = Toast::new(from).title(&note.title).text1(&note.body);
    if !sound {
        t = t.sound(None);
    }
    // These stay on the screen until the owner answers them.
    if matches!(note.kind, Kind::Meeting | Kind::Approval | Kind::Ask) && !note.keys.is_empty() {
        t = t.scenario(Scenario::Reminder);
    }
    for (i, k) in note.keys.iter().enumerate() {
        t = t.add_button(&k.label, &i.to_string());
    }
    let app = app.clone();
    let t = t.on_activated(move |key| {
        let press = key.and_then(|k| k.parse::<usize>().ok()).and_then(|i| note.keys.get(i)).map_or(note.open.clone(), |k| k.press.clone());
        press::act(&app, press);
        Ok(())
    });
    let off = permission();
    t.show().map_err(|e| e.to_string())?;
    // Windows takes it and shows nothing when it is switched off.
    match off {
        "granted" | "unknown" => Ok(()),
        why => Err(why.to_string()),
    }
}

/// Windows moves them to its list by itself, where they stay until they are read.
pub fn clear(_ids: &[String]) {}
