//! The icon in the status bar of a Mac or the tray of Windows.
use crate::{
    core::Core,
    helper,
    machine::Readout,
    modules::{self, Press},
    press, say,
    settings::FanMode,
    windows,
    words::Lang,
};
use std::sync::Mutex;
use tauri::{
    AppHandle, Manager,
    image::Image,
    menu::{CheckMenuItem, Menu, MenuItem, Submenu},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
};

const ID: &str = "orbit";
#[cfg(target_os = "macos")]
const ICONS: [&[u8]; 2] = [include_bytes!("../icons/tray-mac.png"), include_bytes!("../icons/tray-mac-dot.png")];
#[cfg(not(target_os = "macos"))]
const ICONS: [&[u8]; 2] = [include_bytes!("../icons/tray.png"), include_bytes!("../icons/tray-dot.png")];

/// What it shows now, so that nothing is drawn again without need.
#[derive(Default)]
struct Shown(Mutex<Option<Look>>);

#[derive(Clone, PartialEq)]
struct Look {
    say: String,
    calls: bool,
    readout: Option<Readout>,
    /// The values took the place of the icon.
    bare: bool,
    unsent: usize,
    lang: Lang,
    /// The fan's mode, on a computer with a fan that may be set.
    fan: Option<FanMode>,
    /// Something needs the owner, and the values say so with a dot.
    dot: bool,
    /// None: there are no notifications to pause.
    paused: Option<bool>,
}

const FAN: [(&str, FanMode); 6] =
    [("fan:auto", FanMode::Auto), ("fan:quiet", FanMode::Quiet), ("fan:balanced", FanMode::Balanced), ("fan:cool", FanMode::Cool), ("fan:burst", FanMode::Burst), ("fan:manual", FanMode::Manual)];

fn fan_name(lang: Lang, mode: FanMode) -> String {
    match mode {
        FanMode::Auto => "Auto (macOS)".into(),
        FanMode::Quiet => say!(lang, "Quiet", "Senyap"),
        FanMode::Balanced => say!(lang, "Balanced", "Seimbang"),
        FanMode::Cool => say!(lang, "Cool", "Sejuk"),
        FanMode::Burst => "Full burst".into(),
        FanMode::Manual => "Manual".into(),
        FanMode::Custom => say!(lang, "My curve", "Kurvaku"),
    }
}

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
            "command" => windows::command(app),
            "window" => windows::main(app, "computer"),
            "quit" => app.exit(0),
            "hush" => {
                let core = app.state::<std::sync::Arc<Core>>();
                let on = core.state().paused_until <= crate::core::clock();
                // The system ticked the item by itself, so the menu is made again.
                *app.state::<Shown>().0.lock().unwrap_or_else(|e| e.into_inner()) = None;
                crate::notes::pause(&core, on);
                update(app, &core);
            }
            id => {
                if let Some(&(_, mode)) = FAN.iter().find(|x| x.0 == id) {
                    // The system ticked the item by itself, so the menu is made again.
                    *app.state::<Shown>().0.lock().unwrap_or_else(|e| e.into_inner()) = None;
                    if mode == FanMode::Auto || helper::installed() {
                        press::act(app, Press::Fan(mode));
                    } else {
                        windows::main(app, "fans");
                    }
                }
            }
        })
        .build(app)?;
    Ok(())
}

pub fn update(app: &AppHandle, core: &Core) {
    let unsent = core.unsent();
    let next = {
        let s = core.state();
        let (mut say, needs) = modules::status(&s.settings, &s.now()).map(|s| (s.text, s.calls)).unwrap_or_default();
        // Chosen values stay. What Orbit has to say is in the tooltip then, with a dot beside the
        // values when it needs the owner. Only a meeting that is about to start takes their place.
        let meeting = modules::today::takes_over(&s.now()).filter(|_| s.settings.on("today"));
        let readout = s.readout.clone().filter(|_| meeting.is_none());
        if let Some(m) = meeting {
            say = m;
        }
        let needs = needs && s.settings.bar_needs;
        let bare = readout.is_some() && !s.settings.bar_icon;
        let (calls, dot) = (needs && !bare, needs && bare);
        let paused = s.settings.on("notify").then(|| s.paused_until > crate::core::clock());
        let fan = s.fan.filter(|_| s.settings.on("fans")).map(|f| f.mode);
        Look { say, calls, readout, bare, unsent, lang: s.settings.lang, fan, dot, paused }
    };
    let shown = app.state::<Shown>();
    let before = shown.0.lock().unwrap_or_else(|e| e.into_inner()).replace(next.clone());
    if before.as_ref() == Some(&next) {
        return;
    }
    let Some(tray) = app.tray_by_id(ID) else { return };
    let Look { say, calls, readout, bare, lang, fan, dot, paused, .. } = next;
    if before.as_ref().is_none_or(|b| (b.calls, b.bare) != (calls, bare)) {
        let icon = Image::from_bytes(ICONS[usize::from(calls)]).ok();
        let _ = tray.set_icon_templated(icon.filter(|_| !bare));
    }
    title(&tray, &say, readout.as_ref(), dot);
    let tip = match (&say, &readout) {
        // There the values are nowhere else, so they stay under what Orbit says.
        (s, Some(Readout::Line(x))) if cfg!(windows) && !s.is_empty() => format!("Orbit: {s}\n{x}"),
        (s, _) if !s.is_empty() => format!("Orbit: {s}"),
        (_, Some(Readout::Line(x))) => format!("Orbit: {x}"),
        _ => "Orbit".into(),
    };
    let _ = tray.set_tooltip(Some(tip));
    if before.is_none_or(|b| (b.unsent, b.lang, b.fan, b.paused) != (unsent, lang, fan, paused)) {
        // What waits here is only in memory.
        let quit = if unsent > 0 { say!(lang, "Quit ({n} not sent yet)", "Keluar ({n} belum terkirim)", n = unsent) } else { say!(lang, "Quit Orbit", "Keluar dari Orbit") };
        let menu = || -> tauri::Result<Menu<tauri::Wry>> {
            let new = MenuItem::with_id(app, "capture", say!(lang, "New card", "Kartu baru"), true, None::<&str>)?;
            let bar = MenuItem::with_id(app, "command", say!(lang, "Command bar", "Bilah perintah"), true, None::<&str>)?;
            let window = MenuItem::with_id(app, "window", say!(lang, "This computer and settings", "Komputer ini dan pengaturan"), true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", quit, true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&bar, &new, &window])?;
            if let Some(on) = paused {
                menu.append(&CheckMenuItem::with_id(app, "hush", say!(lang, "Pause notifications for 1 hour", "Jeda notifikasi 1 jam"), true, on, None::<&str>)?)?;
            }
            menu.append(&quit)?;
            let Some(now) = fan else { return Ok(menu) };
            let modes = Submenu::new(app, say!(lang, "Fan: {mode}", "Kipas: {mode}", mode = fan_name(lang, now)), true)?;
            for (id, mode) in FAN {
                modes.append(&CheckMenuItem::with_id(app, id, fan_name(lang, mode), true, mode == now, None::<&str>)?)?;
            }
            menu.prepend(&modes)?;
            Ok(menu)
        };
        if let Ok(m) = menu() {
            let _ = tray.set_menu(Some(m));
        }
    }
}

#[cfg(not(target_os = "macos"))]
fn title(tray: &tauri::tray::TrayIcon, say: &str, _: Option<&Readout>, _: bool) {
    let _ = tray.set_title(Some(say));
}

/// Where the icon is on the screen.
pub fn rect(app: &AppHandle) -> Option<tauri::Rect> {
    app.tray_by_id(ID)?.rect().ok()?
}

/// How much of the status bar it takes, in points.
pub fn width(app: &AppHandle) -> Option<f64> {
    if !cfg!(target_os = "macos") {
        return None;
    }
    let r = rect(app)?;
    let scale = app.primary_monitor().ok()??.scale_factor();
    Some(r.size.to_logical::<f64>(scale).width)
}

/// Lights the icon up while a card comes out of it or goes back, as an open menu does.
pub fn light(app: &AppHandle, on: bool) {
    #[cfg(target_os = "macos")]
    if let Some(tray) = app.tray_by_id(ID) {
        let _ = tray.with_inner_tray_icon(move |inner| {
            if let (Some(main), Some(item)) = (objc2::MainThreadMarker::new(), inner.ns_status_item())
                && let Some(button) = item.button(main)
            {
                button.highlight(on);
            }
        });
    }
    #[cfg(not(target_os = "macos"))]
    let _ = (app, on);
}

/// Drawn with digits of one width, so that the bar does not move with every value. Two lines
/// are small and need their own line height.
#[cfg(target_os = "macos")]
fn title(tray: &tauri::tray::TrayIcon, say: &str, readout: Option<&Readout>, dot: bool) {
    use objc2::{AnyThread, MainThreadMarker};
    use objc2_app_kit::{
        NSBaselineOffsetAttributeName, NSColor, NSFont, NSFontAttributeName, NSFontWeightMedium, NSFontWeightRegular, NSForegroundColorAttributeName, NSMutableParagraphStyle,
        NSParagraphStyleAttributeName,
    };
    use objc2_foundation::{NSMutableAttributedString, NSNumber, NSRange, NSString};
    // The dot stands at the end of the first line. An empty place keeps the second one in line.
    let (text, two) = match readout {
        Some(Readout::Two(a, b)) if dot => (format!("{a} ●\n{b}  "), true),
        Some(Readout::Two(a, b)) => (format!("{a}\n{b}"), true),
        Some(Readout::Line(x)) if dot => (format!("{x} ●"), false),
        Some(Readout::Line(x)) => (x.clone(), false),
        None => (say.to_string(), false),
    };
    let _ = tray.with_inner_tray_icon(move |inner| {
        let (Some(main), Some(item)) = (MainThreadMarker::new(), inner.ns_status_item()) else { return };
        let Some(button) = item.button(main) else { return };
        let string = NSString::from_str(&text);
        let all = NSMutableAttributedString::initWithString(NSMutableAttributedString::alloc(), &string);
        let range = NSRange::new(0, string.length());
        unsafe {
            let font = if two { NSFont::monospacedSystemFontOfSize_weight(9.0, NSFontWeightMedium) } else { NSFont::monospacedDigitSystemFontOfSize_weight(13.0, NSFontWeightRegular) };
            all.addAttribute_value_range(NSFontAttributeName, &font, range);
            if two {
                let style = NSMutableParagraphStyle::new();
                style.setMaximumLineHeight(10.0);
                style.setMinimumLineHeight(10.0);
                let offset = NSNumber::new_f64(-5.0);
                all.addAttribute_value_range(NSParagraphStyleAttributeName, &style, range);
                all.addAttribute_value_range(NSBaselineOffsetAttributeName, &offset, range);
            }
        }
        if dot {
            let at = string.rangeOfString(&NSString::from_str("●"));
            if at.length > 0 {
                unsafe { all.addAttribute_value_range(NSForegroundColorAttributeName, &NSColor::systemOrangeColor(), at) };
            }
        }
        button.setAttributedTitle(&all);
    });
}
