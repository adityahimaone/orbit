//! Decides which notifications are new, which wait, which are over, and how they are shown.
use crate::{
    cards,
    core::{Core, State, clock},
    dnd, inbox,
    modules::{self, Key, Look, Note, Press, Reach},
    os, say,
    settings::{Delivery, Kind, When},
    words::{Lang, short},
};
use serde::Serialize;
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};

/// After so many times it is left in the list.
const TRIES: u8 = 5;
/// How long "pause" in the menu lasts.
pub const PAUSE: i64 = 3600;
/// A warning about the computer counts as news for this long.
const FRESH: i64 = 3600;
/// A gap this long between two looks is a sleep or a closed app.
const MISSED: i64 = 120;

/// What was told, and what waits until the quiet ends.
#[derive(Default)]
pub struct Book {
    pub noted: HashSet<String>,
    pub waited: HashSet<String>,
    /// The ones that the system did not take: how often, and when to try again.
    failed: HashMap<String, (u8, i64)>,
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum Hold {
    No,
    All,
    /// Quiet hours in which meetings come through.
    NotMeetings,
}

fn hold(s: &State, at: i64) -> Hold {
    let minute = (at + os::zone(at)).rem_euclid(86_400) / 60;
    let q = s.settings.notify.quiet;
    if s.ruled.hush || s.paused_until > at {
        Hold::All
    } else if !q.holds(minute) {
        Hold::No
    } else if q.meetings {
        Hold::NotMeetings
    } else {
        Hold::All
    }
}

/// Without a connection nobody knows whether these still wait.
fn unsure(id: &str) -> bool {
    id == "changes" || ["approval:", "need:", "renewal:", "ask:", "ended:"].iter().any(|p| id.starts_with(p))
}

impl Book {
    /// The system did not take it. It is told again later, a few times.
    pub fn fail(&mut self, id: &str, at: i64) {
        let f = self.failed.entry(id.to_string()).or_default();
        f.0 += 1;
        if f.0 < TRIES {
            f.1 = at + (10 << f.0);
            self.noted.remove(id);
        }
    }

    /// The new ones, and the ids of those that no longer count.
    fn news(&mut self, now: Vec<Note>, live: bool, hold: Hold, looking: bool, lang: Lang) -> (Vec<Note>, Vec<String>) {
        let ids: HashSet<_> = now.iter().map(|n| n.id.clone()).collect();
        let gone = |id: &String| !ids.contains(id) && (live || !unsure(id));
        let over: Vec<_> = self.noted.iter().filter(|i| gone(i)).cloned().collect();
        self.noted.retain(|i| !gone(i));
        self.waited.retain(|i| !gone(i));
        self.failed.retain(|i, _| !gone(i));
        let mut new: Vec<_> = now.into_iter().filter(|n| !self.noted.contains(&n.id) && (live || !unsure(&n.id))).collect();
        if hold != Hold::No {
            let (tell, wait): (Vec<_>, Vec<_>) = new.into_iter().partition(|n| hold == Hold::NotMeetings && n.kind == Kind::Meeting);
            self.waited.extend(wait.into_iter().map(|n| n.id));
            new = tell;
        }
        if looking {
            // It is on screen already. Only a meeting is easily missed there, so it comes later.
            new.retain(|n| n.kind != Kind::Meeting);
        }
        self.noted.extend(new.iter().map(|n| n.id.clone()));
        let (waited, mut tell): (Vec<_>, Vec<_>) = new.into_iter().partition(|n| self.waited.contains(&n.id) && n.kind != Kind::Meeting);
        if hold == Hold::No {
            self.waited.clear();
        }
        if waited.len() > 1 {
            tell.push(summary(lang, &waited))
        } else {
            tell.extend(waited)
        }
        if looking { (vec![], over) } else { (tell, over) }
    }
}

/// One for all that waited. It names nothing, so it is the same after a break.
fn summary(lang: Lang, all: &[Note]) -> Note {
    let mut kinds: Vec<&str> = vec![];
    for n in all {
        if !kinds.contains(&n.plain.as_str()) {
            kinds.push(&n.plain);
        }
    }
    let title = say!(lang, "{n} things came while it was quiet", "{n} hal datang selama waktu tenang", n = all.len());
    let keys = vec![Key::new(say!(lang, "Show", "Tampilkan"), Look::Main, Press::HubTab)];
    Note { body: short(&kinds.join(", "), 160), keys, ..Note::new(Kind::App, "waited", title, Press::HubTab) }
}

fn told(lang: Lang, when: When) -> Note {
    let (id, title) = match when {
        When::Agent => ("agent", say!(lang, "An agent works on this computer", "Agen sedang bekerja di komputer ini")),
        When::Battery => ("battery", say!(lang, "On battery now", "Sekarang memakai baterai")),
        When::Hot => ("hot", say!(lang, "The processor is hot", "Prosesor panas")),
        When::Disk => ("disk", say!(lang, "The disk is almost full", "Disk hampir penuh")),
        When::Meeting => ("meeting", say!(lang, "A meeting starts soon", "Rapat segera mulai")),
    };
    Note::new(Kind::Computer, format!("rule:{id}"), title, Press::Today)
}

/// All that could be told now.
fn all(s: &mut State, at: i64) -> Vec<Note> {
    let noted = &s.book.noted;
    s.warned.retain(|(t, n)| at - t < FRESH || !noted.contains(&n.id));
    let mut now = modules::notes(&s.settings, &s.now());
    // Sent through Orbit, by the owner or an agent the owner trusts.
    let sent = s.snapshot.iter().flat_map(|x| &x.messages).filter(|_| !s.settings.notify.off.contains(&Kind::App)).map(|m| {
        let plain = say!(s.settings.lang, "A message from Orbit", "Pesan dari Orbit");
        let n = Note { title: short(&m.title, 80), body: short(&m.body, 300), ..Note::new(Kind::App, format!("msg:{}", m.id), plain, Press::HubTab) };
        modules::dress(&s.settings, s.hidden, n)
    });
    now.extend(sent.collect::<Vec<_>>());
    let own = s.ruled.tell.iter().map(|&when| told(s.settings.lang, when)).chain(s.warned.iter().map(|w| w.1.clone()));
    now.extend(own.filter(|n| !s.settings.notify.off.contains(&n.kind)).map(|n| modules::dress(&s.settings, s.hidden, n)));
    now
}

/// Meetings that began and ended while the computer slept or the app was closed.
fn missed(s: &mut State, at: i64) {
    let since = std::mem::replace(&mut s.checked_at, at);
    if since == 0 || at - since <= MISSED || !s.settings.on("today") || s.settings.notify.off.contains(&Kind::Meeting) {
        return;
    }
    let events = s.snapshot.as_ref().and_then(|x| x.today.as_ref()).map_or(&[][..], |t| &t.events);
    let gone: Vec<Note> = events
        .iter()
        .filter(|e| e.to > since && e.to <= at)
        .map(|e| {
            let plain = say!(s.settings.lang, "You missed a meeting", "Ada rapat yang terlewat");
            let title = if e.title.is_empty() { plain.clone() } else { short(&e.title, 80) };
            let n = Note { title, at: Some(e.from), ..Note::new(Kind::Meeting, format!("meeting:{}", e.id()), plain, Press::Today) };
            modules::dress(&s.settings, s.hidden, n)
        })
        .filter(|n| !s.inbox.iter().any(|x| n.id == x.id))
        .collect();
    inbox::record(&mut s.inbox, &gone, at, |_| false);
}

pub fn update(app: &tauri::AppHandle, core: &Core) {
    let at = clock();
    let (new, over, set) = {
        let mut s = core.state();
        let on = s.settings.on("notify");
        os::notify::ready(app, on);
        if !on {
            s.cards.clear();
            s.warned.clear();
            drop(s);
            return cards::sync(app);
        }
        for (id, why) in os::notify::failed() {
            s.tell_error = why;
            s.book.fail(&id, at);
        }
        missed(&mut s, at);
        let mut now = all(&mut s, at);
        cards::refresh(&mut s, &now, at);
        let live = !matches!(s.reach, Reach::Starting | Reach::Offline | Reach::Stopped | Reach::Paused);
        let read = s.snapshot.is_some();
        // Nothing is over before Orbit was read once.
        inbox::record(&mut s.inbox, &now, at, |id| read && (live || !unsure(id)));
        now.retain(|n| s.book.failed.get(&n.id).is_none_or(|f| f.1 <= at));
        if s.quiet_here {
            // The computer in use says these. They wait here in case it stops being the one.
            now.retain(|n| !matches!(n.kind, Kind::Meeting | Kind::Approval | Kind::Ask) || s.book.noted.contains(&n.id));
        }
        let (hold, looking, lang) = (hold(&s, at), s.looking, s.settings.lang);
        let (new, over) = s.book.news(now, live, hold, looking, lang);
        s.cards.retain(|c| !over.contains(&c.note.id));
        (new, over, s.settings.notify.clone())
    };
    os::notify::clear(&over);
    if !new.is_empty() {
        let own = set.delivery == Delivery::Cards && uses(at) == Uses::Cards;
        for n in new {
            if own {
                cards::add(core, n);
                core.state().told_at = at;
            } else {
                post(app, core, n, set.sound);
            }
        }
        if own && set.sound {
            os::chime(app);
        }
    }
    cards::sync(app);
}

/// Hands one to the system, and remembers how that went.
fn post(app: &tauri::AppHandle, core: &Core, n: Note, sound: bool) {
    let id = n.id.clone();
    let done = os::notify::post(app, n, sound);
    let mut s = core.state();
    match done {
        Ok(()) => s.told_at = clock(),
        Err(why) => {
            s.book.fail(&id, clock());
            s.tell_error = why;
        }
    }
}

/// One that cannot wait for the next look, and goes away by itself.
pub fn now(app: &tauri::AppHandle, core: &Core, note: Note) {
    let set = core.state().settings.notify.clone();
    if !core.state().settings.on("notify") || set.off.contains(&note.kind) {
        return;
    }
    os::notify::ready(app, true);
    if set.delivery == Delivery::Cards && uses(clock()) == Uses::Cards {
        cards::add(core, note);
        cards::sync(app);
    } else {
        post(app, core, note, set.sound);
    }
}

/// A made-up one of a kind, the way it would come now.
pub fn test(app: &tauri::AppHandle, core: &Core, kind: Kind) -> Result<(), String> {
    let (note, set) = {
        let s = core.state();
        (modules::dress(&s.settings, s.hidden, sample(s.settings.lang, kind, clock())), s.settings.notify.clone())
    };
    os::notify::ready(app, true);
    if set.delivery == Delivery::Cards && uses(clock()) == Uses::Cards {
        cards::add(core, note);
        cards::sync(app);
        return Ok(());
    }
    os::notify::post(app, note, set.sound).inspect_err(|why| core.state().tell_error.clone_from(why))
}

#[derive(Serialize, PartialEq, Debug, Clone, Copy)]
#[serde(rename_all = "lowercase")]
pub enum Uses {
    Cards,
    /// A Focus is on, so macOS gets them and keeps them silent.
    Focus,
    /// Nobody knows whether one is on.
    Unknown,
    /// No cards on this system.
    None,
}

/// What stands in the way of cards now.
pub fn uses(at: i64) -> Uses {
    if !cfg!(target_os = "macos") {
        return Uses::None;
    }
    match dnd::on((at + os::zone(at)).rem_euclid(86_400) / 60) {
        Some(false) => Uses::Cards,
        Some(true) => Uses::Focus,
        None => Uses::Unknown,
    }
}

/// For the page of the settings.
pub fn about(core: &Core) -> Value {
    let at = clock();
    let permission = os::notify::permission();
    let s = core.state();
    json!({ "uses": uses(at), "quiet": hold(&s, at) != Hold::No, "permission": permission, "told_at": s.told_at, "error": s.tell_error })
}

/// Holds all of them for an hour, or lets them come again.
pub fn pause(core: &Core, on: bool) {
    core.state().paused_until = if on { clock() + PAUSE } else { 0 };
    core.keep();
    core.kick();
}

/// A made-up meeting or other notification, to see that it arrives and how it looks.
pub fn sample(lang: Lang, kind: Kind, at: i64) -> Note {
    let meeting = kind == Kind::Meeting;
    let title = match kind {
        Kind::Meeting => say!(lang, "Design review", "Tinjauan desain"),
        Kind::Approval => say!(lang, "An agent waits for your approval", "Agen menunggu persetujuanmu"),
        Kind::Ask => say!(lang, "An agent asks", "Agen bertanya"),
        Kind::Run => say!(lang, "A run ended", "Sebuah run selesai"),
        Kind::Alert => say!(lang, "Something is broken", "Ada yang rusak"),
        Kind::Renewal => say!(lang, "Something renews soon", "Ada yang segera diperpanjang"),
        Kind::Focus => say!(lang, "The focus time is over", "Waktu fokus selesai"),
        Kind::Computer => say!(lang, "The disk is almost full", "Disk hampir penuh"),
        Kind::App => say!(lang, "An update is ready", "Pembaruan siap"),
    };
    let mut keys = vec![];
    if meeting {
        keys.push(Key::new(say!(lang, "Join", "Gabung"), Look::Main, Press::Nothing));
        keys.push(Key::new(say!(lang, "Snooze 5 min", "Tunda 5 mnt"), Look::Plain, Press::Nothing));
    }
    keys.push(Key::new(say!(lang, "Dismiss", "Tutup"), Look::Plain, Press::Nothing));
    let body = say!(lang, "This is a test", "Ini percobaan");
    let until = meeting.then_some(at + 20);
    Note { title: title.clone(), body, keys, at: meeting.then_some(at + 600), until, ..Note::new(kind, format!("test:{at}:{kind:?}"), title, Press::Nothing) }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        modules::{tests, today},
        settings::{Notify, Settings},
    };

    fn note(id: &str, kind: Kind) -> Note {
        Note::new(kind, id, id.into(), Press::Today)
    }
    fn ids(v: &[Note]) -> Vec<&str> {
        v.iter().map(|n| n.id.as_str()).collect()
    }

    #[test]
    fn each_one_is_shown_once_until_it_is_over() {
        let n = |id| note(id, Kind::Computer);
        let mut b = Book::default();
        let mut go = |now: Vec<Note>, looking| b.news(now, true, Hold::No, looking, Lang::En);
        assert_eq!(ids(&go(vec![n("a")], false).0), ["a"]);
        let (new, over) = go(vec![n("a"), n("b")], false);
        assert_eq!((ids(&new), over), (vec!["b"], vec![]));
        let (new, over) = go(vec![n("b"), n("c"), note("m", Kind::Meeting)], true);
        assert_eq!((new.len(), over), (0, vec!["a".to_string()]));
        // Seen in the popover, so it is not told again. The meeting is, once the popover is closed.
        assert_eq!(ids(&go(vec![n("c"), note("m", Kind::Meeting)], false).0), ["m"]);
    }

    #[test]
    fn what_waited_comes_as_one_and_meetings_may_come_through() {
        let now = || vec![note("approval:1", Kind::Approval), note("meeting:x", Kind::Meeting), note("ask:1", Kind::Ask)];
        let mut b = Book::default();
        assert!(b.news(now(), true, Hold::All, false, Lang::En).0.is_empty());
        assert_eq!(ids(&b.news(now(), true, Hold::NotMeetings, false, Lang::En).0), ["meeting:x"]);
        // Another one while it is quiet, and one that was settled before the end.
        let (new, _) = b.news([now(), vec![note("ended:1", Kind::Run)]].concat()[1..].to_vec(), true, Hold::NotMeetings, false, Lang::En);
        assert!(new.is_empty());
        let (new, _) = b.news(vec![note("ask:1", Kind::Ask), note("ended:1", Kind::Run), note("need:1", Kind::Alert)], true, Hold::No, false, Lang::En);
        assert_eq!(ids(&new), ["need:1", "waited"]);
        assert_eq!((new[1].title.as_str(), new[1].body.as_str()), ("2 things came while it was quiet", "ask:1, ended:1"));
        // One alone comes as itself.
        let mut b = Book::default();
        b.news(vec![note("ask:1", Kind::Ask)], true, Hold::All, false, Lang::En);
        assert_eq!(ids(&b.news(vec![note("ask:1", Kind::Ask)], true, Hold::No, false, Lang::En).0), ["ask:1"]);
    }

    #[test]
    fn offline_only_what_is_known_here_counts() {
        let mut b = Book::default();
        b.news(vec![note("ask:1", Kind::Ask)], true, Hold::No, false, Lang::En);
        let (new, over) = b.news(vec![note("ask:2", Kind::Ask), note("meeting:x", Kind::Meeting)], false, Hold::No, false, Lang::En);
        assert_eq!((ids(&new), over), (vec!["meeting:x"], vec![]));
        let (new, over) = b.news(vec![note("ask:1", Kind::Ask), note("ask:2", Kind::Ask)], true, Hold::No, false, Lang::En);
        assert_eq!((ids(&new), over), (vec!["ask:2"], vec!["meeting:x".to_string()]));
    }

    #[test]
    fn a_kind_that_is_off_is_not_told() {
        let (s, reach) = (tests::snapshot(), Reach::Live);
        let now = modules::Now { at: 1200, waiting: true, update: Some("9.9.9"), ..tests::now(&s, &reach) };
        let kinds = |off: Vec<Kind>| modules::notes(&Settings { notify: Notify { off, ..Default::default() }, ..Default::default() }, &now).iter().map(|n| n.kind).collect::<Vec<_>>();
        let every = kinds(vec![]);
        assert_eq!(every, [Kind::Meeting, Kind::Ask, Kind::App, Kind::App]);
        for k in [Kind::Meeting, Kind::Ask, Kind::App] {
            assert_eq!(kinds(vec![k]), every.iter().copied().filter(|x| *x != k).collect::<Vec<_>>());
        }
    }

    #[test]
    fn a_meeting_comes_as_early_as_chosen_and_waits_when_snoozed() {
        let (mut s, live, off) = (tests::snapshot(), Reach::Live, Reach::Offline);
        s.today.as_mut().unwrap().events[0].place = "Google Meet".into();
        let start = 1720;
        let told = |now: &modules::Now| modules::notes(&Default::default(), now).into_iter().find(|n| n.kind == Kind::Meeting);
        let at = |at, lead| modules::Now { at, lead, ..tests::now(&s, &live) };
        assert!(told(&at(start - 301, 5)).is_none());
        let n = told(&at(start - 300, 5)).unwrap();
        let labels = |n: &Note| n.keys.iter().map(|k| k.label.clone()).collect::<Vec<_>>().join(",");
        // 1720 seconds after 1970 began.
        assert_eq!((n.body.as_str(), labels(&n).as_str(), n.until), ("00:28 – 00:58, Google Meet", "Join,Snooze 4 min,Dismiss", Some(start + 1800)));
        assert_eq!(labels(&told(&at(start - 600, 10)).unwrap()), "Join,Snooze 5 min,Dismiss");
        // Too close to put off. It stays a little after the start.
        assert_eq!(labels(&told(&at(start - 30, 5)).unwrap()), "Join,Dismiss");
        assert!(told(&at(start + 1799, 5)).is_some() && told(&at(start + 1800, 5)).is_none());
        let id = s.today.as_ref().unwrap().events[0].id();
        let snoozed = std::collections::HashMap::from([(id, start - 200)]);
        assert!(told(&modules::Now { snoozed: &snoozed, ..at(start - 201, 5) }).is_none());
        assert!(told(&modules::Now { snoozed: &snoozed, ..at(start - 200, 5) }).is_some());
        // A calendar that may be old says so.
        let n = told(&modules::Now { reach: &off, read_at: 60, zone: 7 * 3600, ..at(start - 60, 5) }).unwrap();
        assert_eq!(n.body, "07:28 – 07:58, Google Meet, calendar read at 07:01");
        assert_eq!([today::snooze(1000, 400), today::snooze(1000, 800), today::snooze(1000, 940)], [Some(700), Some(940), None]);
    }

    #[test]
    fn names_can_stay_away_from_the_cards() {
        let (s, live) = (tests::snapshot(), Reach::Live);
        let set = Settings { notify: Notify { names: false, ..Default::default() }, ..Default::default() };
        let all = modules::notes(&set, &modules::Now { at: 1200, ..tests::now(&s, &live) });
        let line = |n: &Note| (n.title.clone(), n.body.clone(), n.keys.len());
        assert_eq!(all.iter().map(line).collect::<Vec<_>>(), [("A meeting starts soon".into(), String::new(), 3), ("Codex asks".into(), String::new(), 0)]);
        assert_eq!(all[1].open, Press::HubTab);
    }

    #[test]
    fn tells_what_the_browser_would() {
        let mut s = tests::snapshot();
        s.approvals = serde_json::from_value(
            serde_json::json!([{ "id": "a1", "agent": "Muse", "tool": "vercel/deploy", "until": 1100, "href": "/tools?approval=a1" }, { "id": "a2", "agent": "Muse", "tool": "x/y", "until": 1000 }]),
        )
        .unwrap();
        s.hub.needs = serde_json::from_value(serde_json::json!([{ "key": "apps:down", "severity": "danger", "title": "Vault is down" }, { "key": "w", "severity": "warn", "title": "Old" }, { "key": "tools:approval:a1", "severity": "danger", "title": "Muse" }, { "key": "r", "module": "renewal", "severity": "warn", "title": "Domain" }])).unwrap();
        let agents = s.agents.as_mut().unwrap();
        agents.asks.clear();
        agents.ended = serde_json::from_value(serde_json::json!([{ "run": "r1", "card": "c_9", "board": "b", "title": "Tidy up", "harness": "codex", "state": "failed" }])).unwrap();
        let (reach, here) = (Reach::Live, ["c_9".to_string()]);
        let told = |s: &crate::model::Snapshot| {
            let now = modules::Now { here: &here, ..tests::now(s, &reach) };
            modules::notes(&Default::default(), &now).into_iter().map(|n| (n.id, n.title, n.keys.into_iter().map(|k| k.label).collect::<Vec<_>>().join(","))).collect::<Vec<_>>()
        };
        let line = |a: &str, b: &str, c: &str| (a.to_string(), b.to_string(), c.to_string());
        let mut want = vec![
            line("approval:a1", "Muse waits for your approval", "Review,Deny"),
            line("need:apps:down", "Something is broken", "Open,Later"),
            line("renewal:r", "Something renews soon", "Open"),
            line("ended:r1", "Codex failed", "Review,Open here"),
        ];
        assert_eq!(told(&s), want);
        s.access = "read".into();
        want[0].2 = "Review".into();
        want[1].2 = "Open".into();
        assert_eq!(told(&s), want);
    }

    #[test]
    fn says_no_names_after_a_break() {
        let (s, reach) = (tests::snapshot(), Reach::Live);
        let set = Default::default();
        let mut now = tests::now(&s, &reach);
        now.at += 300;
        now.waiting = true;
        let all = modules::notes(&set, &now);
        let text = |all: &[Note]| all.iter().map(|n| format!("{} {} {}", n.title, n.body, n.keys.len())).collect::<Vec<_>>().join("|");
        assert!(text(&all).contains("Standup") && text(&all).contains("Which branch?"), "{}", text(&all));
        now.hidden = true;
        let hidden = modules::notes(&set, &now);
        assert_eq!(hidden.iter().map(|n| &n.id).collect::<Vec<_>>(), all.iter().map(|n| &n.id).collect::<Vec<_>>());
        assert!(!text(&hidden).contains("Standup") && !text(&hidden).contains("Which") && hidden.iter().all(|n| n.keys.is_empty()));
    }
}
