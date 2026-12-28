//! What to do next, and the next meeting.
use super::*;
use crate::{say, words::reason};
use serde_json::json;

pub const MODULE: Module = Module { id: "today", scope: Scope::Writes, ops: &["mark", "tocard"], say, bar, notes, ..super::MODULE };

/// Minutes before a meeting that the status bar counts down, and that the Touch Bar opens.
const COUNT: i64 = 30;
pub const OPENS: i64 = 10;

fn minutes(at: i64, now: i64) -> i64 {
    (at - now + 59).div_euclid(60)
}

fn say(n: &Now) -> Option<Say> {
    if *n.reach != Reach::Live {
        return None;
    }
    let e = n.snapshot?.today.as_ref()?.events.iter().find(|e| (1..=COUNT).contains(&minutes(e.from, n.at)))?;
    let title = if e.title.is_empty() { say!(n.lang, "Meeting", "Rapat") } else { short(&e.title, 20) };
    Some(Say { rank: if minutes(e.from, n.at) <= OPENS { 12 } else { 20 }, text: format!("{title} {}m", minutes(e.from, n.at)), calls: false })
}

/// The meeting that is about to start and was not closed.
pub fn soon<'a>(n: &Now<'a>) -> Option<&'a crate::model::Meeting> {
    let s: &'a Snapshot = n.snapshot?;
    s.today.as_ref()?.events.iter().find(|e| (1..=OPENS).contains(&minutes(e.from, n.at)) && !n.closed.contains(&e.id()))
}

fn meeting_keys(n: &Now, e: &crate::model::Meeting) -> Vec<Key> {
    let mut keys = vec![];
    if !e.join.is_empty() {
        keys.push(Key::new(say!(n.lang, "Join", "Gabung"), Look::Main, Press::Go(e.join.clone())));
    }
    keys.push(Key::new(say!(n.lang, "Not now", "Nanti saja"), Look::Plain, Press::CloseMeeting(e.id())));
    keys
}

fn notes(n: &Now, out: &mut Vec<Note>) {
    if let Some(e) = soon(n) {
        let plain = say!(n.lang, "A meeting starts soon", "Rapat segera mulai");
        // The number of minutes would be wrong while it stands there, the time is not.
        let body = say!(n.lang, "Starts within {m} minutes", "Mulai dalam {m} menit", m = OPENS);
        let title = if e.title.is_empty() { plain.clone() } else { short(&e.title, 80) };
        out.push(Note { id: format!("meeting:{}", e.id()), plain, title, body, keys: meeting_keys(n, e), open: Press::Today });
    }
}

fn bar(n: &Now) -> Option<Bar> {
    if *n.reach != Reach::Live {
        return None;
    }
    if let Some(e) = soon(n) {
        let keys = meeting_keys(n, e);
        let m = minutes(e.from, n.at);
        return Some(Bar { rank: 10, title: short(&e.title, 40), note: say!(n.lang, "Starts in {m} min", "Mulai {m} menit lagi", m = m), keys });
    }
    let s = n.snapshot?;
    let hub = Key::new(if s.hub.problems > 0 { format!("Hub {}", s.hub.problems) } else { "Hub".into() }, Look::Plain, Press::Hub);
    let card = Key::new(say!(n.lang, "+ Card", "+ Kartu"), Look::Plain, Press::Capture);
    let Some(i) = s.today.as_ref()?.items.first() else {
        return Some(Bar { rank: 40, title: say!(n.lang, "Nothing is waiting for you.", "Tidak ada yang menunggu."), note: String::new(), keys: vec![card, hub] });
    };
    let mark = |action: &str| Press::Orbit("mark", json!({ "key": i.key, "action": action }));
    let mut keys = vec![match i.card().filter(|c| n.here.iter().any(|h| h == c)) {
        Some(c) => Key::new(say!(n.lang, "Open here", "Buka di sini"), Look::Main, Press::OpenHere(c.into())),
        None => Key::new(say!(n.lang, "Open", "Buka"), Look::Main, Press::Go(i.href.clone())),
    }];
    keys.push(Key::new(say!(n.lang, "Focus", "Fokus"), Look::Plain, Press::Start(i.key.clone())));
    if i.can_done {
        keys.push(Key::new(say!(n.lang, "Done", "Selesai"), Look::Plain, mark("done")));
    }
    keys.push(Key::new(say!(n.lang, "Later", "Nanti"), Look::Plain, mark("later")));
    keys.push(Key::new(say!(n.lang, "Tomorrow", "Besok"), Look::Plain, mark("tomorrow")));
    keys.extend([card, hub]);
    let why = i.reasons.iter().map(|r| reason(n.lang, r)).find(|r| !r.is_empty()).unwrap_or_default();
    Some(Bar { rank: 40, title: short(&super::title(n.lang, i), 48), note: why, keys })
}
