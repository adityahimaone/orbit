//! Asks GitHub once a day for a newer version of this app. See src/updates.rs.
use super::*;
use crate::say;

pub const MODULE: Module = Module { id: "updates", scope: Scope::Runs, say, notes, ..super::MODULE };

fn say(n: &Now) -> Option<Say> {
    n.update.map(|v| Say { rank: 90, text: say!(n.lang, "Update {v}", "Versi {v}", v = v), calls: false })
}

fn notes(n: &Now, out: &mut Vec<Note>) {
    if let Some(v) = n.update {
        let title = say!(n.lang, "Orbit {v} is ready", "Orbit {v} siap", v = v);
        let body = say!(n.lang, "It downloads from GitHub and starts again.", "Diunduh dari GitHub, lalu dibuka lagi.");
        out.push(Note {
            id: format!("update:{v}"),
            plain: title.clone(),
            title,
            body,
            keys: vec![Key::new(say!(n.lang, "Install", "Pasang"), Look::Main, Press::Update)],
            open: Press::Window("computer"),
        });
    }
}
