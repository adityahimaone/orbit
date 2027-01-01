//! What the pages may ask for. They name a card, a path of Orbit or a program from a list, never
//! a command or a folder.
use crate::{
    care::*,
    freeram::*,
    core::Core,
    engine, exit,
    focus::Do,
    handover, link, os, say,
    settings::{Kind, Settings},
    show, updates, windows,
};
use serde_json::{Value, json};
use std::{
    path::Path,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
};
use tauri::{AppHandle, Manager, State, WebviewWindow, ipc::Invoke};
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_opener::OpenerExt;

type Kept<'a> = State<'a, Arc<Core>>;
type Done<T = ()> = Result<T, String>;

/// A dialog of the system is open.
#[derive(Default)]
pub struct Asking(pub AtomicBool);

pub fn all() -> impl Fn(Invoke) -> bool + Send + Sync + 'static {
    tauri::generate_handler![
        view,
        crate::dev::dev_about,
        crate::dev::dev_stop,
        crate::dev::dev_usage,
        look,
        act,
        settle,
        about,
        save,
        autostart,
        local,
        unlock,
        go,
        go_here,
        start,
        last_log,
        near,
        hand_over,
        handed,
        take_over,
        sleep,
        fit,
        capture,
        window,
        close,
        clipboard,
        picked,
        focus,
        focus_do,
        update,
        exits,
        exit_to,
        set_up,
        allow_selection,
        copy,
        mac_about,
        care_scan,
        care_run,
        care_cancel,
        care_history,
        care_restore,
        care_large,
        care_doubles,
        care_map,
        care_trash,
        care_reveal,
        care_apps,
        care_leftovers,
        care_uninstall,
        care_startup,
        care_startup_set,
        care_tool,
        care_speed,
        care_traffic,
        care_quit,
        ram_about,
        ram_free,
        ram_force,
        ram_again,
        ram_cancel,
        care_access,
        helper_install,
        helper_remove,
        bar_looks,
        notes_about,
        notes_pause,
        cards,
        card_press,
        card_gone,
        card_test,
        notify_test,
        inbox_open,
        inbox_read,
        latency_stats,
        painted,
        popover_shown,
        card_light,
        card_over,
        card_more
    ]
}

#[tauri::command]
fn view(core: Kept) -> Value {
    core.state().view()
}

/// Looks now instead of in a while.
#[tauri::command]
fn look(core: Kept) {
    core.kick();
}

/// Something in Orbit. Asking it can take a while, so none of these run on the main thread.
#[tauri::command(async)]
fn act(app: AppHandle, core: Kept, op: String, args: Value) -> Done<Value> {
    if core.state().hidden && op != "card" {
        return Err("hidden".into());
    }
    let done = core.act(&op, args);
    core.keep();
    show(&app);
    done
}

#[tauri::command(async)]
fn settle(app: AppHandle, core: Kept, id: u64, again: bool) {
    core.settle(id, again);
    core.keep();
    show(&app);
}

/// What does not change while the app runs, or is only of interest in the window.
#[tauri::command(async)]
fn about(app: AppHandle, core: Kept) -> Value {
    json!({
        "version": app.package_info().version.to_string(), "os": std::env::consts::OS,
        "editors": os::editors(), "terminals": os::terminals(), "touch": touch(),
        "modules": crate::modules::MODULES.iter().filter(|m| !m.mac_only || cfg!(target_os = "macos")).map(|m| json!({ "id": m.id, "scope": m.scope, "on": core.state().settings.on(m.id) })).collect::<Vec<_>>(),
        "engine": engine::own(), "installed": os::link_installed(), "selection": os::may_select(false),
        "autostart": app.autolaunch().is_enabled().unwrap_or(false),
    })
}

fn touch() -> Value {
    #[cfg(target_os = "macos")]
    return json!({ "model": crate::touchbar::has_one(), "strip": crate::touchbar::strip() });
    #[cfg(not(target_os = "macos"))]
    json!({ "model": false, "strip": false })
}

#[tauri::command(async)]
fn save(app: AppHandle, window: WebviewWindow, core: Kept, settings: Settings) -> Done {
    let before = core.state().settings.clone();
    if opens(&before, &settings) {
        confirm(&app, &window, say!(before.lang, "stop asking before titles are shown", "berhenti bertanya sebelum judul ditampilkan"))?;
        core.state().hidden = false;
    }
    core.save(settings)?;
    app.state::<crate::machine::Machine>().kick();
    let now = core.state().settings.clone();
    let mut done = Ok(());
    if (&before.hotkey, &before.command_key, before.on("capture")) != (&now.hotkey, &now.command_key, now.on("capture")) {
        done = crate::set_hotkey(&app, &core);
    }
    show(&app);
    done
}

/// Whether titles would no longer be hidden after a break. That is asked with Touch ID or Windows
/// Hello, as showing them is.
fn opens(before: &Settings, next: &Settings) -> bool {
    before.hide_after > 0 && next.clone().tidy().hide_after == 0
}

/// How the status bar would look in each style now, and how wide it is.
#[tauri::command(async)]
fn bar_looks(app: AppHandle, core: Kept) -> Value {
    let s = core.state().settings.clone();
    let machine = app.state::<crate::machine::Machine>();
    let looks = crate::machine::looks(&s, &crate::machine::lock(&machine.live));
    json!({ "looks": looks, "width": crate::tray::width(&app) })
}

#[tauri::command(async)]
fn notes_about(core: Kept) -> Value {
    crate::notes::about(&core)
}

#[tauri::command(async)]
fn notes_pause(app: AppHandle, core: Kept, on: bool) {
    crate::notes::pause(&core, on);
    show(&app);
}

#[tauri::command]
fn cards(core: Kept, places: State<windows::Places>) -> Value {
    json!({ "now": crate::cards::view(&core.state()), "from": *places.from.lock().unwrap() })
}

#[tauri::command(async)]
fn card_press(app: AppHandle, core: Kept, id: u64, key: Option<usize>) {
    crate::cards::act(&app, &core, id, key);
}

#[tauri::command(async)]
fn card_gone(app: AppHandle, core: Kept, id: u64) {
    crate::cards::gone(&app, &core, id);
}

/// The icon lights up while something comes out of it or goes back.
#[tauri::command]
fn card_light(app: AppHandle, on: bool) {
    crate::tray::light(&app, on);
}

/// Whether the pointer is over the cards. Their page is not told, because its window never gets the keys.
#[tauri::command]
fn card_over(app: AppHandle, window: WebviewWindow) -> bool {
    let (Ok(at), Ok(from), Ok(size)) = (app.cursor_position(), window.outer_position(), window.outer_size()) else { return false };
    let (x, y) = (at.x - f64::from(from.x), at.y - f64::from(from.y));
    (0.0..f64::from(size.width)).contains(&x) && (0.0..f64::from(size.height)).contains(&y)
}

/// The rest of them is in the popover, which takes the place of the cards.
#[tauri::command(async)]
fn card_more(app: AppHandle, core: Kept) {
    core.state().cards.clear();
    crate::press::act(&app, crate::modules::Press::HubTab);
}

#[tauri::command(async)]
fn card_test(app: AppHandle, core: Kept) {
    crate::cards::test(&app, &core);
}

/// A made-up notification of one kind, the way a real one would come.
#[tauri::command(async)]
fn notify_test(app: AppHandle, core: Kept, kind: Kind) -> Done {
    crate::notes::test(&app, &core, kind)
}

/// A click on a line of the list.
#[tauri::command(async)]
fn inbox_open(app: AppHandle, core: Kept, id: String) -> Done {
    let press = {
        let mut s = core.state();
        if s.hidden {
            return Err("hidden".into());
        }
        let press = s.inbox.iter().find(|e| e.id == id).ok_or("not_found")?.open();
        crate::inbox::read(&mut s.inbox, Some(&id));
        press
    };
    core.ack(&id);
    crate::press::act(&app, press);
    core.keep();
    show(&app);
    Ok(())
}

/// One line, or all of them.
#[tauri::command(async)]
fn inbox_read(app: AppHandle, core: Kept, id: Option<String>) {
    let unread: Vec<String> = core.state().inbox.iter().filter(|e| !e.read && id.as_ref().is_none_or(|id| e.id == *id)).map(|e| e.id.clone()).collect();
    unread.iter().take(20).for_each(|id| core.ack(id));
    {
        let mut s = core.state();
        crate::inbox::read(&mut s.inbox, id.as_deref());
        // Its card goes with it.
        s.cards.retain(|c| id.as_ref().is_some_and(|id| c.note.id != *id));
    }
    core.keep();
    show(&app);
}

#[tauri::command]
fn latency_stats(latency: State<crate::latency::Latency>) -> Value {
    latency.stats()
}

/// The popover has drawn, after it opened or for the first time.
#[tauri::command(async)]
fn painted(app: AppHandle) -> bool {
    windows::painted(&app)
}

#[tauri::command]
fn popover_shown(window: WebviewWindow) -> bool {
    window.is_visible().unwrap_or(false)
}

#[tauri::command(async)]
fn autostart(app: AppHandle, on: bool) -> Done {
    let a = app.autolaunch();
    if on { a.enable() } else { a.disable() }.map_err(|_| "not_saved".into())
}

/// About this computer. A change of link.json is only applied after Touch ID or Windows Hello.
#[tauri::command(async)]
fn local(app: AppHandle, window: WebviewWindow, core: Kept, op: String, args: Value) -> Done<Value> {
    if !matches!(op.as_str(), "log" | "tree" | "clips" | "clip" | "changes" | "apply" | "discard" | "restart" | "pause" | "resume") {
        return Err("bad_request".into());
    }
    let needs = if op == "tree" { "open" } else { "link" };
    if !core.state().settings.on(needs) {
        return Err("module_off".into());
    }
    if op == "apply" {
        let lang = core.state().settings.lang;
        confirm(&app, &window, say!(lang, "apply a change to what Orbit may reach here", "menerapkan perubahan akses Orbit di sini"))?;
    }
    let done = core.local(&op, args)?;
    if !matches!(op.as_str(), "log" | "tree" | "clips" | "clip" | "changes") {
        core.kick();
    }
    Ok(done)
}

fn confirm(app: &AppHandle, window: &WebviewWindow, why: String) -> Done {
    #[cfg(windows)]
    let handle = window.hwnd().ok().map(|h| h.0 as isize);
    #[cfg(not(windows))]
    let handle = None;
    let asking = app.state::<Asking>();
    asking.0.store(true, Ordering::Relaxed);
    let done = os::unlock(&why, handle);
    asking.0.store(false, Ordering::Relaxed);
    let _ = window.set_focus();
    done
}

/// Shows the titles again.
#[tauri::command(async)]
fn unlock(app: AppHandle, window: WebviewWindow, core: Kept) -> Done {
    let lang = core.state().settings.lang;
    confirm(&app, &window, say!(lang, "show the titles of Orbit", "menampilkan judul di Orbit"))?;
    core.state().hidden = false;
    show(&app);
    Ok(())
}

/// Opens a page of Orbit, or an https address that came from Orbit, in the browser.
pub fn browse(app: &AppHandle, to: &str) -> Done {
    let origin = app.state::<Arc<Core>>().state().link["origin"].as_str().unwrap_or_default().to_string();
    let url = address(&origin, to).ok_or("bad_request")?;
    app.opener().open_url(url, None::<&str>).map_err(|_| "not_opened".into())
}

fn address(origin: &str, to: &str) -> Option<String> {
    if to.chars().any(char::is_control) {
        return None;
    }
    if to.starts_with('/') && !to.starts_with("//") {
        return (origin.starts_with("https://") || origin.starts_with("http://localhost")).then(|| format!("{origin}{to}"));
    }
    to.starts_with("https://").then(|| to.into())
}

#[tauri::command]
fn go(app: AppHandle, to: String) -> Done {
    browse(&app, &to)
}

/// Opens the folder of a card. Where that is, only orbit-link says.
pub fn open_card(core: &Core, card: &str, with: &str) -> Done {
    if !core.state().settings.on("open") {
        return Err("module_off".into());
    }
    let t = core.local("tree", json!({ "card": card }))?;
    let dir = t["dir"].as_str().ok_or("not_found")?;
    let (own, all) = {
        let s = &core.state().settings;
        match with {
            "editor" => (s.editor.clone(), os::editors()),
            "terminal" => (s.terminal.clone(), os::terminals()),
            _ => (String::new(), vec![]),
        }
    };
    if with == "files" {
        return os::open(None, Path::new(dir));
    }
    // The chosen one, if it is still installed.
    let p = all.iter().find(|p| p.id == own).or(all.first()).ok_or("no_program")?;
    os::open(Some(&p.id), Path::new(dir))
}

#[tauri::command(async)]
fn go_here(core: Kept, card: String, with: String) -> Done {
    open_card(&core, &card, &with)
}

#[tauri::command(async)]
fn start(core: Kept) -> Done {
    if !core.state().settings.on("link") {
        return Err("module_off".into());
    }
    let done = engine::connect();
    core.connected(done.clone());
    core.kick();
    done
}

/// The end of the log while Orbit Link itself can not be asked for it.
#[tauri::command(async)]
fn last_log() -> Vec<String> {
    link::last_log()
}

#[tauri::command]
fn sleep(core: Kept, on: bool) {
    core.let_sleep(on);
}

#[tauri::command]
fn fit(window: WebviewWindow, height: f64) {
    windows::fit(&window, height);
}

#[tauri::command(async)]
fn capture(app: AppHandle) {
    windows::capture(&app);
}

#[tauri::command(async)]
fn window(app: AppHandle, page: String) {
    windows::main(&app, &page);
}

#[tauri::command]
fn close(window: WebviewWindow) {
    if window.label() == "popover" {
        let _ = window.hide();
    } else if window.label() == "cards" {
        windows::cards_done(&window);
    } else {
        let _ = window.destroy();
    }
}

/// The text that was copied last. Read only when the owner presses the button for it.
#[tauri::command(async)]
fn clipboard() -> Done<String> {
    let text = arboard::Clipboard::new().and_then(|mut c| c.get_text()).map_err(|_| "no_text")?;
    let text = text.trim();
    if text.is_empty() { Err("no_text".into()) } else { Ok(text.chars().take(8000).collect()) }
}

/// The text that was selected when the key was pressed. Given out once.
#[tauri::command]
fn picked(picked: State<windows::Picked>) -> Option<String> {
    picked.0.lock().ok()?.take()
}

#[tauri::command(async)]
fn focus(app: AppHandle, core: Kept, key: String) -> Done {
    if core.state().hidden {
        return Err("hidden".into());
    }
    let done = core.focus(&key);
    show(&app);
    done
}

#[tauri::command(async)]
fn focus_do(app: AppHandle, core: Kept, what: Do) -> Done {
    let done = core.focus_do(what);
    show(&app);
    done
}

/// Looks for a newer version, or installs the one that was found.
#[tauri::command(async)]
fn update(app: AppHandle, core: Kept, install: bool) -> Done {
    if !core.state().settings.on("updates") {
        return Err("module_off".into());
    }
    let done = if install { updates::install(&app) } else { updates::check(&app) };
    show(&app);
    done
}

fn may_exit(core: &Core) -> Done {
    let s = core.state();
    if s.hidden {
        return Err("hidden".into());
    }
    if s.settings.on("exit") { Ok(()) } else { Err("module_off".into()) }
}

#[tauri::command(async)]
fn exits(core: Kept) -> Done<exit::Exits> {
    may_exit(&core)?;
    Ok(exit::read())
}

#[tauri::command(async)]
fn exit_to(core: Kept, id: String) -> Done {
    may_exit(&core)?;
    exit::set(&id)?;
    core.kick();
    Ok(())
}

/// Sets this computer up with the orbit-link that came with the app, or replaces an older one.
#[tauri::command(async)]
fn set_up(core: Kept, op: String, args: Value) -> Done<Value> {
    if !matches!(op.as_str(), "about" | "setup" | "install") {
        return Err("bad_request".into());
    }
    if !core.state().settings.on("link") {
        return Err("module_off".into());
    }
    if op == "install" {
        // An agent that works would be cut off. Asked now, because the last look can be a minute old.
        let busy = link::ask("status", Value::Null).is_ok_and(|s| s["runs"].as_array().is_some_and(|r| !r.is_empty()));
        if busy {
            return Err("too_busy".into());
        }
    }
    let done = engine::ask(&op, args)?;
    if op == "install" {
        let answers = engine::answers(engine::PATIENCE);
        core.connected(answers.clone());
        core.kick();
        answers?;
    }
    Ok(done)
}

fn may_link(core: &Core) -> Done {
    if core.state().settings.on("link") { Ok(()) } else { Err("module_off".into()) }
}

/// The own computers in the tailnet that can be set up from here.
#[tauri::command(async)]
fn near(core: Kept) -> Done<Vec<handover::Near>> {
    may_link(&core)?;
    handover::near()
}

/// Sends the address and the Access token to one of them, after Touch ID or Windows Hello.
#[tauri::command(async)]
fn hand_over(app: AppHandle, window: WebviewWindow, core: Kept, id: String) -> Done<String> {
    may_link(&core)?;
    let lang = core.state().settings.lang;
    confirm(&app, &window, say!(lang, "send the setup of Orbit to another computer", "mengirim penyiapan Orbit ke komputer lain"))?;
    handover::send(&id)
}

/// Whether a setup from another computer has arrived.
#[tauri::command(async)]
fn handed(app: AppHandle, core: Kept) -> Done<bool> {
    may_link(&core)?;
    Ok(handover::arrived(&app.path().download_dir().map_err(|_| "no_setup_file")?).is_some())
}

/// Uses it, with the code that the other computer shows.
#[tauri::command(async)]
fn take_over(app: AppHandle, core: Kept, code: String) -> Done<Value> {
    may_link(&core)?;
    handover::take(&app.path().download_dir().map_err(|_| "no_setup_file")?, &code)
}

/// Puts the public key of this computer on the clipboard. The pages have nothing else to copy.
#[tauri::command(async)]
fn copy(text: String) -> Result<(), String> {
    if text.len() > 200 {
        return Err("bad_request".into());
    }
    arboard::Clipboard::new().and_then(|mut c| c.set_text(text)).map_err(|_| "not_saved".into())
}

/// Asks macOS for the permission to read selected text.
#[tauri::command(async)]
fn allow_selection() -> bool {
    os::may_select(true)
}

#[cfg(test)]
mod tests {
    use super::{Settings, address, opens};

    #[test]
    fn only_switching_the_break_off_is_confirmed() {
        let after = |hide_after| Settings { hide_after, ..Default::default() };
        assert_eq!([opens(&after(300), &after(0)), opens(&after(300), &after(60)), opens(&after(0), &after(0)), opens(&after(0), &after(300))], [true, false, false, false]);
        // A value that does not exist becomes the default, not "never".
        assert!(!opens(&after(300), &after(7)));
    }

    #[test]
    fn only_orbit_and_https_open() {
        let o = "https://orbit.example.com";
        assert_eq!(address(o, "/kanban?b=1"), Some(format!("{o}/kanban?b=1")));
        assert_eq!(address(o, "https://meet.example.com/x"), Some("https://meet.example.com/x".into()));
        for bad in ["//evil.example", "file:///etc/passwd", "http://plain.example", "javascript:alert(1)", "", "/a\nb"] {
            assert_eq!(address(o, bad), None, "{bad}");
        }
        assert_eq!(address("", "/today"), None);
    }
}
