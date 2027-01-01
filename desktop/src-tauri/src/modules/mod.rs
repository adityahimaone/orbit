//! One feature is one module: what it may do, what it says in the status bar and what it puts
//! on the Touch Bar. To add one, write its file, list it in MODULES and give it words in
//! src/words.ts. The core knows no feature by name.
#![cfg_attr(not(target_os = "macos"), allow(dead_code))] // the Touch Bar
pub mod awake;
mod capture;
mod care;
mod dev;
mod exit;
pub mod fans;
mod focus;
mod hub;
mod link;
mod monitor;
mod notify;
mod open;
pub mod rules;
pub mod today;
mod touchbar;
mod updates;

use crate::{
    focus::{Do, Focus},
    model::{Item, Snapshot},
    settings::{Kind, Settings},
    words::{Lang, short},
};
use serde::Serialize;
use std::collections::HashMap;

/// What a module can do at most. Shown next to its switch.
#[derive(Serialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Scope {
    Reads,
    /// Changes something in Orbit.
    Writes,
    /// Starts programs on this computer.
    Runs,
    /// Changes what Orbit may reach here.
    Access,
    /// Uses an interface that Apple does not document.
    Private,
    /// Removes files from this computer, after they were picked.
    Deletes,
    /// Has a small part that runs as administrator.
    Root,
}

pub struct Module {
    pub id: &'static str,
    pub scope: Scope,
    /// The requests to Orbit that belong to it. Off means they are refused.
    pub ops: &'static [&'static str],
    pub say: fn(&Now) -> Option<Say>,
    pub bar: fn(&Now) -> Option<Bar>,
    pub notes: fn(&Now, &mut Vec<Note>),
    pub mac_only: bool,
}

const MODULE: Module = Module { id: "", scope: Scope::Reads, ops: &[], say: |_| None, bar: |_| None, notes: |_, _| {}, mac_only: false };

pub const MODULES: &[Module] = &[
    today::MODULE,
    focus::MODULE,
    hub::MODULE,
    capture::MODULE,
    open::MODULE,
    awake::MODULE,
    notify::MODULE,
    exit::MODULE,
    link::MODULE,
    updates::MODULE,
    touchbar::MODULE,
    monitor::MODULE,
    care::MODULE,
    fans::MODULE,
    dev::MODULE,
    rules::MODULE,
];

/// How far the app gets right now.
#[derive(Serialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "lowercase")]
pub enum Reach {
    #[default]
    Starting,
    Live,
    /// orbit-link runs, Orbit is not reachable.
    Offline,
    Paused,
    /// orbit-link does not run.
    Stopped,
    /// Orbit answered, and refused. Holds its code.
    #[serde(untagged)]
    Refused(String),
}

/// All that a module may look at.
pub struct Now<'a> {
    pub at: i64,
    pub lang: Lang,
    pub reach: &'a Reach,
    pub hidden: bool,
    pub snapshot: Option<&'a Snapshot>,
    /// Cards that have a folder on this computer.
    pub here: &'a [String],
    /// Meetings whose Touch Bar was closed.
    pub closed: &'a [String],
    /// The Hub button of the Touch Bar was pressed.
    pub on_hub: bool,
    /// A change of link.json waits for a yes.
    pub waiting: bool,
    pub focus: Option<&'a Focus>,
    /// A newer version of this app.
    pub update: Option<&'a str>,
    /// The fans of this Mac, when they can be set.
    pub fan: Option<FanNow>,
    /// When Orbit was read last.
    pub read_at: i64,
    /// Seconds that the clock here is ahead of UTC.
    pub zone: i64,
    /// Minutes before a meeting that it is announced.
    pub lead: i64,
    /// The status bar counts down to a meeting.
    pub counts: bool,
    /// Until when a meeting is not mentioned.
    pub snoozed: &'a HashMap<String, i64>,
}

impl Now<'_> {
    /// The time of the day here, such as 09:30.
    pub fn clock(&self, at: i64) -> String {
        let m = (at + self.zone).rem_euclid(86_400) / 60;
        format!("{:02}:{:02}", m / 60, m % 60)
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct FanNow {
    pub rpm: u32,
    pub temp: Option<f32>,
    pub mode: crate::settings::FanMode,
}

/// What the status bar says. The lowest rank wins.
#[derive(Clone, Debug, PartialEq)]
pub struct Say {
    pub rank: u8,
    pub text: String,
    /// The icon gets a dot.
    pub calls: bool,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Bar {
    pub rank: u8,
    pub title: String,
    pub note: String,
    pub keys: Vec<Key>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Key {
    pub label: String,
    pub look: Look,
    pub press: Press,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Look {
    Plain,
    Main,
    /// Has to be held for a second.
    Hold,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Press {
    OpenHere(String),
    /// A path of Orbit, or the https address of a meeting or pull request.
    Go(String),
    Orbit(&'static str, serde_json::Value),
    CloseMeeting(String),
    SnoozeMeeting {
        id: String,
        from: i64,
    },
    /// Starts the timer for an item of Today.
    Start(String),
    Focus(Do),
    Capture,
    Hub,
    HubTab,
    Today,
    /// A page of the window.
    Window(&'static str),
    Update,
    Unlock,
    /// Only for show.
    Nothing,
    Fan(crate::settings::FanMode),
    /// Stops the automatic quit that was announced.
    RamCancel,
}

/// A notification, as a card of our own or of the system.
#[derive(Clone, Debug, PartialEq)]
pub struct Note {
    /// The same thing has the same id, so it is shown once.
    pub id: String,
    pub kind: Kind,
    /// The title without a name, for after a break.
    pub plain: String,
    pub title: String,
    pub body: String,
    /// At most three fit.
    pub keys: Vec<Key>,
    /// A click on the notification itself.
    pub open: Press,
    /// When the thing itself begins.
    pub at: Option<i64>,
    /// It stays until then. None: a few seconds.
    pub until: Option<i64>,
}

impl Note {
    pub fn new(kind: Kind, id: impl Into<String>, plain: String, open: Press) -> Note {
        Note { id: id.into(), kind, title: plain.clone(), plain, body: String::new(), keys: vec![], open, at: None, until: None }
    }
    /// Without a name. What its buttons say about a meeting or this computer gives none away.
    fn bare(self, hidden: bool) -> Note {
        let safe = !hidden && matches!(self.kind, Kind::Meeting | Kind::Focus | Kind::Computer | Kind::App);
        let open = if hidden { Press::Unlock } else { self.open };
        Note { title: self.plain.clone(), body: String::new(), keys: if safe { self.keys } else { vec![] }, open, ..self }
    }
}

impl Key {
    pub fn new(label: impl Into<String>, look: Look, press: Press) -> Key {
        Key { label: short(&label.into(), 28), look, press }
    }
}

pub fn active<'a>(s: &'a Settings) -> impl Iterator<Item = &'static Module> + 'a {
    MODULES.iter().filter(|m| s.on(m.id) && (!m.mac_only || cfg!(target_os = "macos")))
}

/// Says whether a request to Orbit may be made with the modules that are on.
pub fn allowed(s: &Settings, op: &str) -> bool {
    active(s).any(|m| m.ops.contains(&op))
}

/// One thing at a time. After a break the names are gone, and only a count is left.
pub fn status(s: &Settings, now: &Now) -> Option<Say> {
    if now.hidden && *now.reach == Reach::Live {
        let n = now.snapshot.map_or(0, |x| x.today.as_ref().map_or(0, |t| t.total));
        return Some(Say { rank: 0, text: if n > 0 { n.to_string() } else { String::new() }, calls: false });
    }
    active(s).filter_map(|m| (m.say)(now)).min_by_key(|x| x.rank)
}

pub fn bar(s: &Settings, now: &Now) -> Option<Bar> {
    if now.hidden {
        return Some(Bar {
            rank: 0,
            title: crate::say!(now.lang, "Titles are hidden", "Judul disembunyikan"),
            note: String::new(),
            keys: vec![Key::new(crate::say!(now.lang, "Show", "Tampilkan"), Look::Main, Press::Unlock)],
        });
    }
    active(s).filter_map(|m| (m.bar)(now)).min_by_key(|x| x.rank)
}

pub fn notes(s: &Settings, now: &Now) -> Vec<Note> {
    let mut all = vec![];
    active(s).for_each(|m| (m.notes)(now, &mut all));
    all.into_iter().map(|n| dress(s, now.hidden, n)).filter(|n| !s.notify.off.contains(&n.kind)).collect()
}

/// Three buttons at most, and no names where the owner wants none.
pub fn dress(s: &Settings, hidden: bool, mut n: Note) -> Note {
    n.keys.truncate(3);
    if hidden || !s.notify.names { n.bare(hidden) } else { n }
}

/// Mail comes without its words.
pub fn title(lang: Lang, i: &Item) -> String {
    if i.kind == "mail" { crate::say!(lang, "A mail that matters", "Email penting") } else { i.title.clone() }
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use serde_json::json;

    pub fn snapshot() -> Snapshot {
        serde_json::from_value(json!({
            "now": 1000, "rev": 1, "origin": "https://orbit.example.com", "access": "write",
            "today": { "total": 21, "items": [
                { "key": "card:c_1", "kind": "card", "title": "Ship the Today page", "href": "/kanban?b=b_1&c=c_1", "reasons": ["due_today"], "canDone": false },
                { "key": "mail:a:b", "kind": "mail", "title": "", "href": "/mail", "reasons": ["urgent_mail"], "canDone": true }],
                "events": [{ "from": 1000 + 720, "to": 1000 + 2520, "title": "Standup", "join": "https://meet.example.com/x" }] },
            "hub": { "problems": 2, "urgent": 1 },
            "agents": { "asks": [{ "run": "r_1", "card": "c_2", "board": "b_1", "harness": "codex", "question": "Which branch?", "options": ["main", "develop"] }],
                "active": [{ "card": "c_3", "board": "b_1", "title": "Fix backup retention", "harness": "claude", "state": "running", "at": 280 }] }
        }))
        .unwrap()
    }

    pub fn now<'a>(s: &'a Snapshot, reach: &'a Reach) -> Now<'a> {
        Now {
            at: 1000,
            lang: Lang::En,
            reach,
            hidden: false,
            snapshot: Some(s),
            here: &[],
            closed: &[],
            on_hub: false,
            waiting: false,
            focus: None,
            update: None,
            fan: None,
            read_at: 1000,
            zone: 0,
            lead: 10,
            counts: true,
            snoozed: none(),
        }
    }

    fn none() -> &'static HashMap<String, i64> {
        static NONE: std::sync::OnceLock<HashMap<String, i64>> = std::sync::OnceLock::new();
        NONE.get_or_init(HashMap::new)
    }

    fn text(set: &Settings, n: &Now) -> String {
        status(set, n).map(|s| s.text).unwrap_or_default()
    }

    #[test]
    fn the_status_bar_says_one_thing_and_the_most_pressing() {
        let set = Settings::default();
        let mut s = snapshot();
        let live = Reach::Live;
        assert_eq!(text(&set, &now(&s, &live)), "Standup 12m");
        // Old numbers are never shown as if they were live.
        assert_eq!(text(&set, &now(&s, &Reach::Offline)), "Offline");
        assert_eq!(text(&set, &Now { hidden: true, ..now(&s, &live) }), "21");
        assert_eq!(text(&set, &Now { lang: Lang::Id, at: 1000 + 700, ..now(&s, &live) }), "Standup 1m");
        s.today.as_mut().unwrap().events.clear();
        assert_eq!(text(&set, &now(&s, &live)), "Codex asks");
        s.agents.as_mut().unwrap().asks.clear();
        assert_eq!(text(&set, &now(&s, &live)), "1 down");
        s.hub.urgent = 0;
        assert_eq!(text(&set, &now(&s, &live)), "1 run");
        s.agents.as_mut().unwrap().active.clear();
        assert_eq!(status(&set, &now(&s, &live)), None);
    }

    #[test]
    fn a_module_that_is_off_is_silent_and_may_ask_nothing() {
        let s = snapshot();
        let mut set = Settings::default();
        assert!(allowed(&set, "mark") && allowed(&set, "answer") && allowed(&set, "card"));
        assert!(!allowed(&set, "approve") && !allowed(&set, "state"));
        set.off = vec!["today".into()];
        assert_eq!(text(&set, &now(&s, &Reach::Live)), "Codex asks");
        assert!(!allowed(&set, "mark"));
        set.off = MODULES.iter().map(|m| m.id.to_string()).collect();
        assert_eq!(status(&set, &now(&s, &Reach::Offline)), None);
        assert_eq!(bar(&set, &now(&s, &Reach::Live)), None);
    }

    #[test]
    fn the_touch_bar_follows_the_moment() {
        let set = Settings::default();
        let mut s = snapshot();
        let labels = |b: &Bar| b.keys.iter().map(|k| k.label.clone()).collect::<Vec<_>>();
        // Twelve minutes ahead is too early, so it is the agent's turn.
        let b = bar(&set, &now(&s, &Reach::Live)).unwrap();
        assert_eq!((b.title.as_str(), labels(&b)), ("Which branch?", vec!["main".into(), "develop".into(), "Open".into()]));
        let b = bar(&set, &Now { at: 1000 + 180, ..now(&s, &Reach::Live) }).unwrap();
        assert_eq!((b.title.as_str(), b.note.as_str(), labels(&b)), ("Standup", "Starts in 9 min", vec!["Join".into(), "Not now".into()]));
        // Closed once, it stays closed.
        let closed = [s.today.as_ref().unwrap().events[0].id()];
        assert_eq!(bar(&set, &Now { at: 1000 + 180, closed: &closed, ..now(&s, &Reach::Live) }).unwrap().title, "Which branch?");
        // A longer form can only be opened.
        s.agents.as_mut().unwrap().asks[0].more = 1;
        assert_eq!(labels(&bar(&set, &now(&s, &Reach::Live)).unwrap()), ["Open"]);
        s.agents.as_mut().unwrap().asks.clear();
        let b = bar(&set, &now(&s, &Reach::Live)).unwrap();
        assert_eq!((b.title.as_str(), labels(&b)), ("Ship the Today page", vec!["Open".into(), "Focus".into(), "Later".into(), "Tomorrow".into(), "+ Card".into(), "Hub 2".into()]));
        let here = ["c_1".to_string()];
        assert_eq!(labels(&bar(&set, &Now { here: &here, ..now(&s, &Reach::Live) }).unwrap())[0], "Open here");
        let b = bar(&set, &Now { on_hub: true, ..now(&s, &Reach::Live) }).unwrap();
        assert_eq!(b.title, "Fix backup retention");
        assert_eq!(b.keys.last().unwrap().look, Look::Hold);
        // The timer goes before Today, and a change of link.json before both.
        let f = Focus::new("card:c_1", "Ship the Today page", 25, 1000);
        let with = Now { focus: Some(&f), ..now(&s, &Reach::Live) };
        assert_eq!(labels(&bar(&set, &with).unwrap()), ["Pause", "Done", "Hub"]);
        assert_eq!(status(&set, &with).unwrap().text, "Ship the Today… 25m");
        assert_eq!(labels(&bar(&set, &Now { at: 1000 + 1500, ..with }).unwrap())[..2], ["Done", "10 more min"]);
        let b = bar(&set, &Now { waiting: true, ..now(&s, &Reach::Live) }).unwrap();
        assert_eq!((labels(&b), b.keys[0].press.clone()), (vec!["Review".into(), "Hub 2".into()], Press::Window("changes")));
        // Nothing that has a name is left after a break.
        let b = bar(&set, &Now { hidden: true, ..now(&s, &Reach::Live) }).unwrap();
        assert_eq!((b.title.as_str(), b.keys[0].press.clone()), ("Titles are hidden", Press::Unlock));
    }
}
