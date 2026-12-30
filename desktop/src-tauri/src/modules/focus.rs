//! A timer for one item. What it took makes the estimates of Today better.
use super::*;
use crate::{focus::Do, say, settings::Kind};

pub const MODULE: Module = Module { id: "focus", scope: Scope::Writes, ops: &["focus"], say, bar, notes, ..super::MODULE };

fn say(n: &Now) -> Option<Say> {
    let f = n.focus?;
    let left = f.left(n.at);
    let text = if !f.running() {
        say!(n.lang, "Paused, {left}m", "Dijeda, {left}m", left = left)
    } else if left == 0 {
        say!(n.lang, "Time is up", "Waktu habis")
    } else {
        format!("{} {left}m", short(&f.title, 16))
    };
    Some(Say { rank: 15, text, calls: f.running() && left == 0 })
}

fn keys(n: &Now, f: &crate::focus::Focus) -> Vec<Key> {
    let over = f.left(n.at) == 0;
    let key = |label: String, look, what| Key::new(label, look, Press::Focus(what));
    let done = key(say!(n.lang, "Done", "Selesai"), Look::Main, Do::Done);
    let more = key(say!(n.lang, "10 more min", "10 menit lagi"), Look::Plain, Do::More);
    let hold = if f.running() { key(say!(n.lang, "Pause", "Jeda"), Look::Plain, Do::Pause) } else { key(say!(n.lang, "Resume", "Lanjut"), Look::Plain, Do::Resume) };
    if over { vec![done, more] } else { vec![hold, done] }
}

fn bar(n: &Now) -> Option<Bar> {
    let f = n.focus?;
    let left = f.left(n.at);
    let note = if left == 0 { say!(n.lang, "Time is up", "Waktu habis") } else { say!(n.lang, "{left} min left", "Sisa {left} menit", left = left) };
    let mut keys = keys(n, f);
    keys.push(Key::new("Hub", Look::Plain, Press::Hub));
    // A meeting that starts and the Hub that was asked for go first.
    Some(Bar { rank: 25, title: short(&f.title, 48), note, keys })
}

fn notes(n: &Now, out: &mut Vec<Note>) {
    if let Some(f) = n.focus.filter(|f| f.running() && f.left(n.at) == 0) {
        let up = say!(n.lang, "Time is up", "Waktu habis");
        // With more time it can be up again.
        out.push(Note { body: f.title.clone(), keys: keys(n, f), ..Note::new(Kind::Focus, format!("focus:{}:{}", f.started, f.planned), up, Press::Today) });
    }
}
