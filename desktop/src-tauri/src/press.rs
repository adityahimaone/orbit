//! What a key on the Touch Bar or a button of a notification does.
#![cfg_attr(target_os = "linux", allow(dead_code))] // it has neither
use crate::{
    commands,
    core::Core,
    modules::{Press, today},
    show, updates, windows,
};
use std::sync::Arc;
use tauri::{AppHandle, Manager};

/// Orbit can take a moment to answer, so this never runs on the main thread.
pub fn act(app: &AppHandle, press: Press) {
    let app = app.clone();
    std::thread::spawn(move || run(&app, press));
}

fn run(app: &AppHandle, press: Press) {
    let core = app.state::<Arc<Core>>().inner().clone();
    core.state().on_hub = false;
    let window = |open: fn(&AppHandle)| {
        let a = app.clone();
        let _ = app.run_on_main_thread(move || open(&a));
        Ok(())
    };
    let done = match press {
        Press::OpenHere(card) => commands::open_card(&core, &card, "editor"),
        Press::Go(to) => {
            // Joining a meeting is the end of its reminder.
            close_meetings(&core, &to);
            commands::browse(app, &to)
        }
        Press::Orbit(op, args) => core.act(op, args).map(drop),
        Press::CloseMeeting(id) => {
            let mut s = core.state();
            crate::inbox::read(&mut s.inbox, Some(&format!("meeting:{id}")));
            s.closed.push(id);
            drop(s);
            Ok(())
        }
        Press::SnoozeMeeting { id, from } => {
            core.snooze_meeting(id, from);
            core.keep();
            Ok(())
        }
        Press::Nothing => Ok(()),
        Press::RamCancel => {
            app.state::<crate::freeram::FreeRam>().cancel();
            Ok(())
        }
        Press::Start(key) => core.focus(&key),
        Press::Focus(what) => core.focus_do(what),
        Press::Update => updates::install(app),
        Press::Capture => window(windows::capture),
        Press::Today => window(|a| windows::popover(a, Some("today"))),
        Press::HubTab => window(|a| windows::popover(a, Some("hub"))),
        Press::Window(page) => {
            let a = app.clone();
            let _ = app.run_on_main_thread(move || windows::main(&a, page));
            Ok(())
        }
        Press::Hub => {
            let busy = {
                let mut s = core.state();
                s.on_hub = true;
                s.snapshot.as_ref().and_then(|x| x.agents.as_ref()).is_some_and(|a| !a.active.is_empty() || !a.asks.is_empty())
            };
            if busy {
                Ok(())
            } else {
                core.state().on_hub = false;
                window(|a| windows::popover(a, Some("hub")))
            }
        }
        Press::Unlock => window(|a| windows::popover(a, None)),
        Press::Fan(mode) => {
            let mut s = core.state().settings.clone();
            s.fan.mode = mode;
            let done = core.save(s);
            app.state::<crate::machine::Machine>().kick();
            done
        }
    };
    if done.is_err() {
        // Neither has room to explain, the popover does.
        let _ = window(|a| windows::popover(a, None));
    }
    show(app);
}

fn close_meetings(core: &Core, to: &str) {
    let mut s = core.state();
    let now = crate::core::clock();
    // A room can be used twice a day, so only the one that is near.
    let near = |e: &&crate::model::Meeting| e.join == to && (e.from - now) <= today::EARLIEST * 60 && e.to > now;
    let soon: Vec<_> = s.snapshot.iter().filter_map(|x| x.today.as_ref()).flat_map(|t| &t.events).filter(near).map(|e| e.id()).collect();
    for id in &soon {
        crate::inbox::read(&mut s.inbox, Some(&format!("meeting:{id}")));
    }
    s.closed.extend(soon);
}
