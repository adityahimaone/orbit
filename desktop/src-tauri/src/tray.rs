//! The icon in the status bar of a Mac or the tray of Windows.
use crate::{core::Core, modules, say, windows};
use std::sync::Mutex;
use tauri::{
    AppHandle, Manager,
    image::Image,
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
};

const ID: &str = "orbit";
#[cfg(target_os = "macos")]
const ICONS: [&[u8]; 2] = [include_bytes!("../icons/tray-mac.png"), include_bytes!("../icons/tray-mac-dot.png")];
#[cfg(not(target_os = "macos"))]
const ICONS: [&[u8]; 2] = [include_bytes!("../icons/tray.png"), include_bytes!("../icons/tray-dot.png")];

/// What it shows now, so that nothing is drawn again without need.
#[derive(Default)]
struct Shown(Mutex<Option<(String, bool, usize, crate::words::Lang)>>);

pub fn make(app: &AppHandle) -> tauri::Result<()> {
    app.manage(Shown::default());
    TrayIconBuilder::with_id(ID)
        .icon_templated(Image::from_bytes(ICONS[0])?)
        .tooltip("Orbit")
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, e| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, rect, .. } = e {
                windows::toggle(tray.app_handle(), rect);
            }
        })
        .on_menu_event(|app, e| match e.id().as_ref() {
            "capture" => windows::capture(app),
            "window" => windows::main(app, "computer"),
            "quit" => app.exit(0),
            _ => {}
        })
        .build(app)?;
    Ok(())
}

pub fn update(app: &AppHandle, core: &Core) {
    let unsent = core.unsent();
    let (say, lang) = {
        let s = core.state();
        (modules::status(&s.settings, &s.now()), s.settings.lang)
    };
    let (text, calls) = say.map(|s| (s.text, s.calls)).unwrap_or_default();
    let shown = app.state::<Shown>();
    let next = Some((text.clone(), calls, unsent, lang));
    let before = std::mem::replace(&mut *shown.0.lock().unwrap_or_else(|e| e.into_inner()), next.clone());
    if before == next {
        return;
    }
    let Some(tray) = app.tray_by_id(ID) else { return };
    let _ = tray.set_title(Some(&text));
    let _ = tray.set_tooltip(Some(if text.is_empty() { "Orbit".into() } else { format!("Orbit: {text}") }));
    if before.as_ref().is_none_or(|b| b.1 != calls)
        && let Ok(icon) = Image::from_bytes(ICONS[usize::from(calls)])
    {
        let _ = tray.set_icon_templated(Some(icon));
    }
    if before.is_none_or(|b| (b.2, b.3) != (unsent, lang)) {
        // What waits here is only in memory.
        let quit = if unsent > 0 { say!(lang, "Quit ({n} not sent yet)", "Keluar ({n} belum terkirim)", n = unsent) } else { say!(lang, "Quit Orbit", "Keluar dari Orbit") };
        let menu = || {
            let new = MenuItem::with_id(app, "capture", say!(lang, "New card", "Kartu baru"), true, None::<&str>)?;
            let window = MenuItem::with_id(app, "window", say!(lang, "This computer and settings", "Komputer ini dan pengaturan"), true, None::<&str>)?;
            Menu::with_items(app, &[&new, &window, &MenuItem::with_id(app, "quit", quit, true, None::<&str>)?])
        };
        if let Ok(m) = menu() {
            let _ = tray.set_menu(Some(m));
        }
    }
}
