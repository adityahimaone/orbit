#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
//! Orbit in the status bar. See docs/DESKTOP.md.
mod cards;
mod care;
mod commands;
mod core;
mod dev;
mod dnd;
mod engine;
mod exit;
mod focus;
mod handover;
mod helper;
mod link;
mod machine;
mod model;
mod modules;
mod notes;
mod os;
mod press;
mod settings;
#[cfg(target_os = "macos")]
mod touchbar;
mod tray;
mod updates;
mod vault;
mod windows;
mod words;

use crate::core::{Core, clock};
use std::{sync::Arc, time::Duration};
use tauri::{AppHandle, Emitter, Manager, RunEvent};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

/// How often it checks for a break, the time of the next meeting and the battery.
const TICK: Duration = Duration::from_secs(10);

/// Shows everywhere what the core knows now.
pub fn show(app: &AppHandle) {
    let core = app.state::<Arc<Core>>();
    let _ = app.emit("view", core.state().view());
    tray::update(app, &core);
    #[cfg(target_os = "macos")]
    touchbar::update(app);
    notes::update(app, &core);
}

pub fn set_hotkey(app: &AppHandle, core: &Core) -> Result<(), String> {
    let keys = app.global_shortcut();
    let _ = keys.unregister_all();
    let s = core.state().settings.clone();
    let mut done = Ok(());
    if !s.command_key.is_empty() {
        done = keys.on_shortcut(s.command_key.as_str(), |app, _, e| {
            if e.state == ShortcutState::Pressed {
                windows::command(app);
            }
        });
    }
    if !s.hotkey.is_empty() && s.on("capture") {
        done = done.and(keys.on_shortcut(s.hotkey.as_str(), |app, _, e| {
            if e.state == ShortcutState::Pressed {
                windows::capture_selection(app);
            }
        }));
    }
    // Another program has it.
    done.map_err(|_| "hotkey_taken".into())
}

/// Looks for news in the background, and at the clock.
fn watch(app: AppHandle, core: Arc<Core>) {
    #[allow(clippy::default_constructed_unit_structs)] // it is one only where the tests run
    let mut awake = os::Awake::default();
    let (mut looked, mut before) = (0, clock());
    // After an update of the app, Orbit Link follows without a click.
    if core.state().settings.on("link") {
        core.connected(engine::connect());
    }
    let mut again = engine::Again::default();
    loop {
        let now = clock();
        // The clock jumped: the computer slept, which is a break too.
        let slept = if now - before > 60 { u64::MAX } else { 0 };
        if slept > 0 {
            core.slept(before);
        }
        before = now;
        core.away(os::idle().max(slept));
        let every = if core.state().looking { 15 } else { 60 };
        if core.take_kick() || now - looked >= every {
            looked = now;
            core.look();
            // Windows does not start a program again that ended.
            let stopped = core.state().reach == modules::Reach::Stopped && core.state().settings.on("link");
            if again.due(stopped, now) {
                core.connected(engine::connect());
                core.look();
            }
        }
        awake.set(core.stay_awake(os::battery()));
        updates::daily(&app);
        show(&app);
        core.keep();
        windows::tidy(&app);
        core.rest(TICK);
    }
}

fn main() {
    let app = tauri::Builder::default()
        // A second start shows the one that runs.
        .plugin(tauri_plugin_single_instance::init(|app, _, _| windows::main(app, "computer")))
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_autostart::init(tauri_plugin_autostart::MacosLauncher::LaunchAgent, None))
        .invoke_handler(commands::all())
        .on_window_event(windows::event)
        .setup(|app| {
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);
            let file = app.path().app_config_dir()?.join("settings.json");
            let first = !file.exists();
            let vault = vault::File(file.with_file_name("kept.bin"));
            let core = Arc::new(Core::new(file, Box::new(vault), Box::new(link::ask)));
            app.manage(dev::Shown::default());
            app.manage(core.clone());
            app.manage(windows::Places::default());
            app.manage(windows::Picked::default());
            app.manage(updates::Next::default());
            app.manage(commands::Asking::default());
            app.manage(machine::Machine::default());
            app.manage(care::Care::default());
            let handle = app.handle().clone();
            tray::make(&handle)?;
            #[cfg(target_os = "macos")]
            touchbar::start(&handle);
            let _ = set_hotkey(&handle, &core);
            if first {
                let _ = core.save(Default::default());
                windows::main(&handle, if os::link_installed() { "computer" } else { "setup" });
            }
            let (h, c) = (handle.clone(), core.clone());
            std::thread::spawn(move || machine::watch(h, c));
            #[cfg(debug_assertions)]
            if std::env::var_os("ORBIT_TRY_CARD").is_some() {
                let (h, c) = (handle.clone(), core.clone());
                std::thread::spawn(move || {
                    let wait = |s| std::thread::sleep(Duration::from_secs(s));
                    wait(12);
                    println!("card {:?} width {:?} uses {:?}", tray::rect(&h), tray::width(&h), crate::notes::uses(core::clock()));
                    crate::cards::test(&h, &c);
                    wait(28);
                    windows::main(&h, "bar");
                    wait(5);
                    windows::main(&h, "notify");
                    wait(5);
                    if let Some(r) = tray::rect(&h) {
                        let g = h.clone();
                        let _ = h.run_on_main_thread(move || windows::toggle(&g, r));
                    }
                });
            }
            std::thread::spawn(move || watch(handle, core));
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("the app did not start");
    app.run(|app, e| match e {
        // It lives in the status bar, so closing the last window ends nothing.
        RunEvent::ExitRequested { api, code: None, .. } => api.prevent_exit(),
        RunEvent::Exit => {
            machine::give_back();
            app.state::<Arc<Core>>().keep();
        }
        _ => {}
    });
}
