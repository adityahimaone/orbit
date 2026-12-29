//! Three windows, made when they are needed and destroyed when they are not, because each one
//! costs the memory of a web page.
use crate::core::{Core, clock};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, Rect, WebviewUrl, WebviewWindow, WebviewWindowBuilder, Window, WindowEvent};

const POPOVER: f64 = 384.0;
const TALLEST: f64 = 720.0;
const GAP: f64 = 8.0;
/// A hidden popover opens at once again within this time.
const KEEP: i64 = 60;

#[derive(Default)]
pub struct Places {
    /// The icon that the popover hangs on.
    icon: Mutex<Option<Rect>>,
    hidden_at: Mutex<Option<(i64, std::time::Instant)>>,
}

type Builder<'a> = WebviewWindowBuilder<'a, tauri::Wry, AppHandle>;

fn build<'a>(app: &'a AppHandle, label: &str, page: &str, size: (f64, f64)) -> tauri::Result<Builder<'a>> {
    let url = WebviewUrl::App(format!("index.html?w={page}").into());
    // Only the app's own pages load here. Links open in the browser.
    Ok(WebviewWindowBuilder::new(app, label, url)
        .title("Orbit")
        .inner_size(size.0, size.1)
        .resizable(false)
        .visible(false)
        .on_navigation(|u| u.scheme() == "tauri" || matches!(u.host_str(), Some("tauri.localhost")) || (cfg!(debug_assertions) && u.host_str() == Some("localhost"))))
}

fn floating(b: Builder) -> tauri::Result<WebviewWindow> {
    let w = b.decorations(false).transparent(true).shadow(cfg!(target_os = "macos")).always_on_top(true).skip_taskbar(true).visible_on_all_workspaces(true).build()?;
    #[cfg(target_os = "macos")]
    over_full_screen(&w);
    Ok(w)
}

/// Lets it open above an app that fills the screen.
#[cfg(target_os = "macos")]
fn over_full_screen(w: &WebviewWindow) {
    use objc2_app_kit::{NSWindow, NSWindowCollectionBehavior as B};
    if let Ok(p) = w.ns_window() {
        let w: &NSWindow = unsafe { &*p.cast() };
        w.setCollectionBehavior(B::CanJoinAllSpaces | B::FullScreenAuxiliary);
    }
}

fn front(w: &WebviewWindow) {
    let _ = w.show();
    let _ = w.set_focus();
}

/// A click on the icon opens the popover or closes it.
pub fn toggle(app: &AppHandle, icon: Rect) {
    let p = app.state::<Places>();
    *p.icon.lock().unwrap() = Some(icon);
    // The same click took the focus from the popover, which hid it.
    let just = p.hidden_at.lock().unwrap().is_some_and(|(_, t)| t.elapsed().as_millis() < 250);
    if !just {
        // Every opening starts on the owner's first tab. A second click only closes it.
        if app.get_webview_window("popover").is_some_and(|w| w.is_visible().unwrap_or(false)) {
            if let Some(w) = app.get_webview_window("popover") {
                let _ = w.hide();
            }
            app.state::<Arc<Core>>().state().looking = false;
            return;
        }
        let first = app.state::<Arc<Core>>().state().settings.tabs.first().map(|t| t.id());
        popover(app, first);
    }
}

pub fn popover(app: &AppHandle, tab: Option<&str>) {
    let w = match app.get_webview_window("popover") {
        Some(w) => w,
        None => match build(app, "popover", &format!("popover&tab={}", tab.unwrap_or("today")), (POPOVER, 480.0)).and_then(floating) {
            Ok(w) => w,
            Err(_) => return,
        },
    };
    if let Some(t) = tab {
        let _ = w.emit("tab", t);
    }
    *app.state::<Places>().hidden_at.lock().unwrap() = None;
    let core = app.state::<Arc<Core>>();
    core.state().looking = true;
    place(app, &w);
    front(&w);
    core.kick();
}

/// Under the icon on a Mac, above it on Windows, and always on the screen.
fn place(app: &AppHandle, w: &WebviewWindow) {
    let Some(icon) = *app.state::<Places>().icon.lock().unwrap() else {
        let _ = w.center();
        return;
    };
    let scale = w.scale_factor().unwrap_or(1.0);
    let (at, size) = (icon.position.to_physical::<f64>(scale), icon.size.to_physical::<f64>(scale));
    let Ok(own) = w.outer_size() else { return };
    let Some(screen) = app.monitor_from_point(at.x, at.y).ok().flatten().or_else(|| w.primary_monitor().ok().flatten()) else { return };
    let (left, top, width, height) = (f64::from(screen.position().x), f64::from(screen.position().y), f64::from(screen.size().width), f64::from(screen.size().height));
    let spot = spot((at.x, at.y, size.width, size.height), (f64::from(own.width), f64::from(own.height)), (left, top, width, height), GAP * scale);
    let _ = w.set_position(PhysicalPosition::new(spot.0, spot.1));
}

fn spot(icon: (f64, f64, f64, f64), own: (f64, f64), screen: (f64, f64, f64, f64), gap: f64) -> (f64, f64) {
    let x = (icon.0 + icon.2 / 2.0 - own.0 / 2.0).min(screen.0 + screen.2 - own.0 - gap).max(screen.0 + gap);
    let above = icon.1 > screen.1 + screen.3 / 2.0;
    let y = if above { icon.1 - own.1 - gap } else { icon.1 + icon.3 + gap / 2.0 };
    (x, y.max(screen.1))
}

/// The page says how tall it is.
pub fn fit(w: &WebviewWindow, height: f64) {
    let width = match w.label() {
        "popover" => POPOVER,
        "capture" => CAPTURE.0,
        "command" => COMMAND.0,
        _ => return,
    };
    let _ = w.set_size(LogicalSize::new(width, height.clamp(80.0, TALLEST)));
    if w.label() == "popover" {
        place(w.app_handle(), w);
    }
}

const CAPTURE: (f64, f64) = (640.0, 260.0);
const COMMAND: (f64, f64) = (640.0, 440.0);

/// The command bar. The key opens it and closes it.
pub fn command(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("command") {
        let _ = w.destroy();
        return;
    }
    if let Ok(w) = build(app, "command", "command", COMMAND).and_then(floating) {
        let _ = w.center();
        front(&w);
    }
}

pub fn capture(app: &AppHandle) {
    if !app.state::<Arc<Core>>().state().settings.on("capture") {
        return;
    }
    if let Some(w) = app.get_webview_window("capture") {
        return front(&w);
    }
    if let Ok(w) = build(app, "capture", "capture", CAPTURE).and_then(floating) {
        let _ = w.center();
        front(&w);
    }
}

/// The text that was selected when the key was pressed, until the page asks for it.
#[derive(Default)]
pub struct Picked(pub Mutex<Option<String>>);

/// Reads the selected text before the window takes the focus away from it.
pub fn capture_selection(app: &AppHandle) {
    let wanted = {
        let core = app.state::<Arc<Core>>();
        let s = core.state();
        s.settings.on("capture") && s.settings.selection
    };
    if !wanted {
        return capture(app);
    }
    let app = app.clone();
    std::thread::spawn(move || {
        let text = crate::os::selection().map(|t| t.trim().chars().take(8000).collect::<String>()).filter(|t| !t.is_empty());
        let there = text.is_some();
        *app.state::<Picked>().0.lock().unwrap() = text;
        let a = app.clone();
        let _ = app.run_on_main_thread(move || {
            capture(&a);
            // A page that is open already asks only when it is told.
            if there {
                let _ = a.emit_to("capture", "picked", ());
            }
        });
    });
}

pub fn main(app: &AppHandle, page: &str) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.emit("page", page);
        return front(&w);
    }
    let made = build(app, "main", &format!("main&page={page}"), (960.0, 640.0)).and_then(|b| b.resizable(true).min_inner_size(760.0, 520.0).center().build());
    if let Ok(w) = made {
        front(&w);
    }
}

pub fn event(w: &Window, e: &WindowEvent) {
    let app = w.app_handle();
    match (w.label(), e) {
        ("popover", WindowEvent::Focused(false)) => {
            // The page of a dialog of the system takes the focus too, such as Touch ID.
            if app.state::<crate::commands::Asking>().0.load(std::sync::atomic::Ordering::Relaxed) {
                return;
            }
            let _ = w.hide();
            *app.state::<Places>().hidden_at.lock().unwrap() = Some((clock(), std::time::Instant::now()));
            app.state::<Arc<Core>>().state().looking = false;
        }
        // Nothing is lost when it goes: it opens again at once.
        ("command", WindowEvent::Focused(false)) => {
            if let Some(w) = app.get_webview_window("command") {
                let _ = w.destroy();
            }
        }
        // Text that was typed is kept until Esc: a click elsewhere may be to copy something.
        (_, WindowEvent::Destroyed) => {}
        _ => {}
    }
}

/// Destroys a popover that nobody opened again.
pub fn tidy(app: &AppHandle) {
    let p = app.state::<Places>();
    let mut at = p.hidden_at.lock().unwrap();
    if at.is_some_and(|(t, _)| clock() - t >= KEEP) {
        *at = None;
        if let Some(w) = app.get_webview_window("popover") {
            let _ = w.destroy();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::spot;

    #[test]
    fn hangs_on_the_icon_and_stays_on_the_screen() {
        // A Mac: below the menu bar, in the middle of the icon.
        assert_eq!(spot((1000.0, 0.0, 40.0, 24.0), (384.0, 500.0), (0.0, 0.0, 1440.0, 900.0), 8.0), (828.0, 28.0));
        // Close to the edge of a second screen on the left.
        assert_eq!(spot((-30.0, 0.0, 40.0, 24.0), (384.0, 500.0), (-1440.0, 0.0, 1440.0, 900.0), 8.0).0, -392.0);
        // Windows: above the bar at the bottom.
        assert_eq!(spot((1800.0, 1040.0, 24.0, 40.0), (384.0, 700.0), (0.0, 0.0, 1920.0, 1080.0), 8.0), (1528.0, 332.0));
    }
}
