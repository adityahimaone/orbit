//! Orbit Link on this computer: whether it works, and changes of link.json that wait for a yes.
use super::*;
use crate::{say, settings::Kind};

pub const MODULE: Module = Module { id: "link", scope: Scope::Access, say, bar, notes, ..super::MODULE };

fn say(n: &Now) -> Option<Say> {
    let text = match n.reach {
        Reach::Live if n.waiting => return Some(Say { rank: 35, text: say!(n.lang, "Review link.json", "Tinjau link.json"), calls: true }),
        Reach::Live | Reach::Starting => return None,
        Reach::Paused => say!(n.lang, "Paused", "Dijeda"),
        Reach::Refused(_) => say!(n.lang, "No access", "Tanpa akses"),
        Reach::Offline | Reach::Stopped => "Offline".into(),
    };
    Some(Say { rank: 10, text, calls: false })
}

fn review(n: &Now) -> Key {
    Key::new(say!(n.lang, "Review", "Tinjau"), Look::Main, Press::Window("changes"))
}

/// Applying it needs Touch ID or Windows Hello, so the keys only lead there.
fn bar(n: &Now) -> Option<Bar> {
    if !n.waiting {
        return None;
    }
    let problems = n.snapshot.map_or(0, |s| s.hub.problems);
    let hub = Key::new(if problems > 0 { format!("Hub {problems}") } else { "Hub".into() }, Look::Plain, Press::Hub);
    let title = say!(n.lang, "A change of link.json waits", "Perubahan link.json menunggu");
    Some(Bar { rank: 22, title, note: say!(n.lang, "Asked from Orbit", "Diminta dari Orbit"), keys: vec![review(n), hub] })
}

fn notes(n: &Now, out: &mut Vec<Note>) {
    if n.waiting {
        let title = say!(n.lang, "Orbit wants to change this computer", "Orbit ingin mengubah komputer ini");
        let body = say!(n.lang, "Read the change of link.json before it counts.", "Baca perubahan link.json sebelum berlaku.");
        out.push(Note { body, keys: vec![review(n)], ..Note::new(Kind::App, "changes", title, Press::Window("changes")) });
    }
}
