//! What to do next, and the next meeting.
use super::*;
use crate::{model::Meeting, say, settings::Kind, words::reason};
use serde_json::json;

pub const MODULE: Module = Module { id: "today", scope: Scope::Writes, ops: &["mark", "tocard"], say, bar, notes, ..super::MODULE };

/// Minutes before a meeting that the status bar counts down, and that the Touch Bar opens.
const COUNT: i64 = 30;
pub const OPENS: i64 = 10;
/// The most minutes before a meeting that it can be announced.
pub const EARLIEST: i64 = 15;

fn minutes(at: i64, now: i64) -> i64 {
    (at - now + 59).div_euclid(60)
}

/// A meeting without an end stays announced until this many seconds after it began.
const LATE: i64 = 300;
/// How long a snooze is, and how long before the start it ends at the latest.
const SNOOZE: i64 = 300;
const LAST: i64 = 60;
/// A calendar that was read longer ago than this is said to be old.
const OLD: i64 = 600;

fn say(n: &Now) -> Option<Say> {
    if *n.reach != Reach::Live || !n.counts {
        return None;
    }
    let (left, text) = countdown(n, COUNT)?;
    Some(Say { rank: if left <= OPENS { 12 } else { 20 }, text, calls: false })
}

/// The next meeting within so many minutes, as the status bar says it.
fn countdown(n: &Now, within: i64) -> Option<(i64, String)> {
    let e = n.snapshot?.today.as_ref()?.events.iter().find(|e| (1..=within).contains(&minutes(e.from, n.at)))?;
    let title = if e.title.is_empty() || n.hidden { say!(n.lang, "Meeting", "Rapat") } else { short(&e.title, 20) };
    let left = minutes(e.from, n.at);
    Some((left, format!("{title} {left}m")))
}

/// Takes the place of the values of the computer shortly before a meeting.
pub fn takes_over(n: &Now) -> Option<String> {
    if *n.reach != Reach::Live || !n.counts {
        return None;
    }
    countdown(n, OPENS).map(|c| c.1)
}

/// Until when a snooze that is asked for now lasts. None: the meeting is too close.
pub fn snooze(from: i64, now: i64) -> Option<i64> {
    let until = (now + SNOOZE).min(from - LAST);
    (until > now).then_some(until)
}

/// The meeting that is about to start and was not closed.
pub fn soon<'a>(n: &Now<'a>) -> Option<&'a crate::model::Meeting> {
    let s: &'a Snapshot = n.snapshot?;
    s.today.as_ref()?.events.iter().find(|e| (1..=OPENS).contains(&minutes(e.from, n.at)) && !n.closed.contains(&e.id()))
}

fn meeting_keys(n: &Now, e: &Meeting) -> Vec<Key> {
    let mut keys = vec![];
    if !e.join.is_empty() {
        keys.push(Key::new(say!(n.lang, "Join", "Gabung"), Look::Main, Press::Go(e.join.clone())));
    }
    keys.push(Key::new(say!(n.lang, "Not now", "Nanti saja"), Look::Plain, Press::CloseMeeting(e.id())));
    keys
}

fn notes(n: &Now, out: &mut Vec<Note>) {
    let events = n.snapshot.and_then(|s| s.today.as_ref()).map_or(&[][..], |t| &t.events);
    // It stays until it is over, so that one that was not seen is still there.
    let end = |e: &Meeting| e.to.max(e.from + LATE);
    let near = |e: &&Meeting| n.at >= e.from - n.lead * 60 && n.at < end(e);
    for e in events.iter().filter(near).filter(|e| !n.closed.contains(&e.id()) && n.snoozed.get(&e.id()).is_none_or(|&u| u <= n.at)).take(3) {
        let plain = say!(n.lang, "A meeting starts soon", "Rapat segera mulai");
        // The number of minutes would be wrong while it stands there, the time is not.
        let mut body = vec![if e.to > e.from { format!("{} – {}", n.clock(e.from), n.clock(e.to)) } else { n.clock(e.from) }];
        if !e.place.is_empty() {
            body.push(short(&e.place, 60));
        }
        // It may have moved since.
        if *n.reach != Reach::Live || n.at - n.read_at > OLD {
            body.push(say!(n.lang, "calendar read at {t}", "kalender dibaca {t}", t = n.clock(n.read_at)));
        }
        let mut keys = vec![];
        if !e.join.is_empty() {
            keys.push(Key::new(say!(n.lang, "Join", "Gabung"), Look::Main, Press::Go(e.join.clone())));
        }
        if let Some(until) = snooze(e.from, n.at) {
            let m = minutes(until, n.at);
            keys.push(Key::new(say!(n.lang, "Snooze {m} min", "Tunda {m} mnt", m = m), Look::Plain, Press::SnoozeMeeting { id: e.id(), from: e.from }));
        }
        keys.push(Key::new(say!(n.lang, "Dismiss", "Tutup"), Look::Plain, Press::CloseMeeting(e.id())));
        out.push(Note {
            title: if e.title.is_empty() { plain.clone() } else { short(&e.title, 80) },
            body: body.join(", "),
            keys,
            at: Some(e.from),
            until: Some(end(e)),
            ..Note::new(Kind::Meeting, format!("meeting:{}", e.id()), plain, Press::Today)
        });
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
