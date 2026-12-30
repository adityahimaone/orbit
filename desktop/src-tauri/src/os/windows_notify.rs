//! Notifications with buttons on Windows. The installer registers the name they come from.
use crate::{modules::Note, press};
use tauri::AppHandle;
use tauri_winrt_notification::Toast;

pub fn ready(_app: &AppHandle, _on: bool) {}

pub fn post(app: &AppHandle, note: Note, sound: bool) {
    let from = if cfg!(debug_assertions) { Toast::POWERSHELL_APP_ID.to_string() } else { app.config().identifier.clone() };
    let mut t = Toast::new(&from).title(&note.title).text1(&note.body);
    if !sound {
        t = t.sound(None);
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
    // A notification that fails is no reason to stop: the status bar says it too.
    let _ = t.show();
}

/// Windows moves them to its list by itself, where they stay until they are read.
pub fn clear(_ids: &[String]) {}
