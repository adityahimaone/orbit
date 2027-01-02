//! Holds what the app knows, asks orbit-link for news, and passes on what the owner does.
//! It knows nothing of windows, so all of it can be tested.
use crate::{
    focus::{self, Focus},
    model::Snapshot,
    modules::{self, Now, Reach, awake},
    settings::Settings,
    updates::{Stage, Update},
    vault::Vault,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    collections::{HashMap, HashSet, VecDeque},
    path::PathBuf,
    sync::{Condvar, Mutex, MutexGuard},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

type Ask = Box<dyn Fn(&str, Value) -> Result<Value, String> + Send + Sync>;

const MAX_QUEUE: usize = 50;
/// These can be sent later without surprise. An answer or a stop can not: by then it is about something else.
const LATER: [&str; 5] = ["mark", "snooze", "card", "focus", "ack"];
/// Seconds without input after which nobody is at the computer.
const AWAY: u64 = 120;
/// A Today that is older than this is not worth showing after a start.
const OLD: i64 = 7 * 86_400;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Queued {
    pub id: u64,
    op: String,
    args: Value,
    /// Why Orbit did not take it, once it was asked.
    code: String,
}

#[derive(Default)]
pub struct State {
    pub settings: Settings,
    pub reach: Reach,
    pub link: Value,
    /// The code of why Orbit Link could not be started here, or "".
    pub stuck: String,
    trees: Vec<Value>,
    pub here: Vec<String>,
    raw: Value,
    pub snapshot: Option<Snapshot>,
    read_at: i64,
    pub hidden: bool,
    /// Items that were dealt with here and may still be in the last snapshot.
    gone: HashSet<String>,
    queue: VecDeque<Queued>,
    refused: Vec<Queued>,
    last: u64,
    let_sleep: bool,
    pub awake: bool,
    /// What the rules that hold now ask for.
    pub ruled: modules::rules::Effects,
    pub closed: Vec<String>,
    pub on_hub: bool,
    pub looking: bool,
    pub focus: Option<Focus>,
    pub update: Option<Update>,
    /// What the status bar says about the computer itself.
    pub readout: Option<crate::machine::Readout>,
    pub fan: Option<crate::modules::FanNow>,
    /// Notifications that were shown, so none is shown twice.
    pub book: crate::notes::Book,
    /// All of them, until they are dealt with.
    pub inbox: Vec<crate::inbox::Entry>,
    /// When meetings that passed were last looked for.
    pub checked_at: i64,
    /// When the system last took a notification, and what it said the last time it did not.
    pub told_at: i64,
    pub tell_error: String,
    /// Another computer is the one in use, so meetings and questions stay quiet here.
    pub quiet_here: bool,
    /// Somebody used this computer a moment ago.
    pub active: bool,
    /// Until when a meeting is not mentioned.
    pub snoozed: HashMap<String, i64>,
    /// All notifications wait until then.
    pub paused_until: i64,
    /// What runs out on this computer, and since when it is news.
    pub warned: Vec<(i64, crate::modules::Note)>,
    pub cards: Vec<crate::cards::Card>,
    pub last_card: u64,
    kick: bool,
}

/// What the vault holds.
#[derive(Serialize, Deserialize, Default)]
#[serde(default)]
struct Kept {
    raw: Value,
    read_at: i64,
    saved_at: i64,
    hidden: bool,
    queue: VecDeque<Queued>,
    refused: Vec<Queued>,
    last: u64,
    closed: Vec<String>,
    noted: Vec<String>,
    inbox: Vec<crate::inbox::Entry>,
    checked_at: i64,
    snoozed: std::collections::BTreeMap<String, i64>,
    paused_until: i64,
    focus: Option<Focus>,
}

pub struct Core {
    state: Mutex<State>,
    bell: Condvar,
    file: PathBuf,
    vault: Box<dyn Vault>,
    /// What the vault has, without the time.
    saved: Mutex<Vec<u8>>,
    ask: Ask,
}

pub fn clock() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs() as i64)
}

/// True when the request did not leave this computer.
fn unsent(code: &str) -> bool {
    matches!(code, "stopped" | "offline")
}

impl Core {
    pub fn new(file: PathBuf, vault: Box<dyn Vault>, ask: Ask) -> Core {
        let mut state = State { settings: Settings::load(&file), ..Default::default() };
        if state.settings.keep {
            if let Some(k) = vault.load().and_then(|b| serde_json::from_slice(&b).ok()) {
                state.restore(k, clock());
            }
        } else {
            vault.clear();
        }
        Core { state: Mutex::new(state), bell: Condvar::new(), file, vault, saved: Mutex::default(), ask }
    }

    /// Writes down what should outlive the app, if it is different from the last time.
    pub fn keep(&self) {
        let s = self.state();
        if !s.settings.keep {
            return;
        }
        let mut noted: Vec<_> = s.book.noted.iter().cloned().collect();
        noted.sort();
        let mut k = Kept {
            raw: s.raw.clone(),
            read_at: s.read_at,
            saved_at: 0,
            hidden: s.hidden,
            queue: s.queue.clone(),
            refused: s.refused.clone(),
            last: s.last,
            closed: s.closed.clone(),
            noted,
            inbox: s.inbox.clone(),
            checked_at: s.checked_at,
            snoozed: s.snoozed.clone().into_iter().collect(),
            paused_until: s.paused_until,
            focus: s.focus.clone(),
        };
        drop(s);
        let mut saved = self.saved.lock().unwrap_or_else(|e| e.into_inner());
        let Ok(now) = serde_json::to_vec(&k) else { return };
        if *saved == now {
            return;
        }
        k.saved_at = clock();
        if serde_json::to_vec(&k).is_ok_and(|b| self.vault.save(&b)) {
            *saved = now;
        }
    }

    pub fn state(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Keeps why Orbit Link could not be started, for the pages.
    pub fn connected(&self, done: Result<(), String>) {
        self.state().stuck = done.err().unwrap_or_default();
    }

    /// Looks now instead of later.
    pub fn kick(&self) {
        self.state().kick = true;
        self.bell.notify_all();
    }

    /// True once after a kick.
    pub fn take_kick(&self) -> bool {
        std::mem::take(&mut self.state().kick)
    }

    /// Waits, but not longer than the next kick.
    pub fn rest(&self, at_most: Duration) {
        drop(self.bell.wait_timeout_while(self.state(), at_most, |s| !s.kick));
    }

    pub fn local(&self, op: &str, args: Value) -> Result<Value, String> {
        (self.ask)(op, args)
    }

    pub(crate) fn orbit(&self, op: &str, args: Value) -> Result<Value, String> {
        (self.ask)("orbit", json!({ "op": op, "args": args }))
    }

    /// One look at orbit-link and, through it, at Orbit.
    pub fn look(&self) {
        let link = self.local("status", Value::Null);
        let trees = link.is_ok().then(|| self.local("trees", Value::Null).ok()).flatten();
        let mut reach = match &link {
            Err(_) => Reach::Stopped,
            Ok(l) if l["paused"] == true => Reach::Paused,
            Ok(l) if l["connected"] != true => Reach::Offline,
            Ok(_) => Reach::Live,
        };
        let mut news = None;
        if reach == Reach::Live {
            self.send_queue();
            let (rev, at, mark, lang, active) = {
                let s = self.state();
                let known = s.snapshot.as_ref().filter(|_| s.gone.is_empty());
                (known.map(|x| x.rev), known.map(|x| x.now), known.map(|x| x.mark), s.settings.lang, s.active)
            };
            match self.orbit("state", json!({ "rev": rev, "at": at, "mark": mark, "lang": lang, "active": active })) {
                Ok(v) => news = Some(v),
                Err(code) if unsent(&code) || code == "link_lost" || code == "no_answer" || code == "too_busy" => reach = Reach::Offline,
                Err(code) => reach = Reach::Refused(code),
            }
        }
        let mut s = self.state();
        if link.is_ok() {
            s.stuck.clear();
        }
        s.link = link.unwrap_or(Value::Null);
        s.trees = trees.and_then(|t| t["trees"].as_array().cloned()).unwrap_or_default();
        s.here = s.trees.iter().filter_map(|t| t["card"].as_str().map(String::from)).collect();
        if let Reach::Refused(_) = reach {
            // The owner took the access back, so what was read before goes too.
            s.raw = Value::Null;
            s.snapshot = None;
        }
        // Without an answer this computer can not know, and then it rings.
        s.quiet_here = reach == Reach::Live && news.as_ref().and_then(|v| v["rings"].as_bool()).map_or(s.quiet_here, |r| !r);
        if let Some(v) = news {
            s.read_at = clock();
            if v["same"] != true {
                match serde_json::from_value::<Snapshot>(v.clone()) {
                    Ok(x) => {
                        // Cards that waited for the name of a board can go now.
                        s.kick |= s.snapshot.is_none() && !s.queue.is_empty();
                        let acks = x.acks.clone();
                        s.snapshot = Some(x);
                        s.raw = v;
                        s.apply(&acks);
                        // What still waits here is not in Orbit yet.
                        let waits: HashSet<String> = s.queue.iter().filter_map(|q| hides(&q.op, &q.args)).collect();
                        s.gone = waits;
                        s.prune();
                    }
                    Err(_) => reach = Reach::Refused("bad_answer".into()),
                }
            }
        }
        s.reach = reach;
    }

    fn send_queue(&self) {
        loop {
            let Some(mut q) = self.state().queue.front().cloned() else { return };
            if !self.state().give_board(&q.op, &mut q.args) {
                return; // its board is known after the first look at Orbit
            }
            let answer = self.orbit(&q.op, q.args.clone());
            let mut s = self.state();
            match answer {
                Err(code) if unsent(&code) => return,
                // Nothing of the owner's is lost with a notice that Orbit did not want to hear of.
                Err(_) if q.op == "ack" => {
                    if s.queue.front().is_some_and(|f| f.id == q.id) {
                        s.queue.pop_front();
                    }
                }
                Err(code) => {
                    // The owner's words are not thrown away because Orbit did not take them.
                    if s.queue.front().is_some_and(|f| f.id == q.id) {
                        s.queue.pop_front();
                    }
                    s.refused.push(Queued { code, ..q });
                }
                Ok(_) => {
                    if s.queue.front().is_some_and(|f| f.id == q.id) {
                        s.queue.pop_front();
                    }
                }
            }
        }
    }

    /// The owner dealt with a notice here, so the other computers can drop it.
    pub fn ack(&self, id: &str) {
        let mut s = self.state();
        // Only what other computers have under the same name.
        if !modules::allowed(&s.settings, "ack") || id.starts_with("test:") || id.starts_with("rule:") || id == "waited" || s.queue.len() >= MAX_QUEUE {
            return;
        }
        s.last += 1;
        let n = s.last;
        s.queue.push_back(Queued { id: n, op: "ack".into(), args: json!({ "id": id }), code: String::new() });
        drop(s);
        self.kick();
    }

    /// Something the owner does. `{"queued": true}` when it waits here for a connection.
    pub fn act(&self, op: &str, mut args: Value) -> Result<Value, String> {
        {
            let mut s = self.state();
            if !modules::allowed(&s.settings, op) {
                return Err("module_off".into());
            }
            s.give_board(op, &mut args);
            // Taking back what was never sent.
            if op == "mark" && args["action"] == "undo" {
                let key = args["key"].as_str().unwrap_or_default().to_string();
                s.gone.remove(&key);
                let before = s.queue.len();
                s.queue.retain(|q| q.args["key"] != key.as_str());
                if s.queue.len() != before {
                    return Ok(json!({}));
                }
            }
        }
        let answer = self.orbit(op, args.clone());
        let mut s = self.state();
        let out = match answer {
            Err(code) if unsent(&code) && LATER.contains(&op) && args["action"] != "undo" => {
                if s.queue.len() >= MAX_QUEUE {
                    return Err("queue_full".into());
                }
                s.last += 1;
                let id = s.last;
                s.queue.push_back(Queued { id, op: op.into(), args: args.clone(), code: String::new() });
                json!({ "queued": true })
            }
            other => other?,
        };
        if let Some(key) = hides(op, &args) {
            s.gone.insert(key);
            s.prune();
        }
        drop(s);
        self.kick();
        Ok(out)
    }

    /// Sends something again that Orbit refused, or lets it go.
    pub fn settle(&self, id: u64, again: bool) {
        let mut s = self.state();
        if let Some(i) = s.refused.iter().position(|q| q.id == id) {
            let q = s.refused.remove(i);
            if again {
                s.queue.push_back(Queued { code: String::new(), ..q });
            }
        }
        drop(s);
        self.kick();
    }

    pub fn save(&self, next: Settings) -> Result<(), String> {
        let next = next.tidy();
        next.save(&self.file).map_err(|_| "not_saved")?;
        let mut s = self.state();
        if s.settings.lang != next.lang {
            s.snapshot = None; // its titles are in the other language
        }
        let forget = s.settings.keep && !next.keep;
        s.settings = next;
        drop(s);
        if forget {
            self.vault.clear();
            self.saved.lock().unwrap_or_else(|e| e.into_inner()).clear();
        }
        self.kick();
        Ok(())
    }

    /// Starts the timer for an item of Today. One that runs is ended first, and its time counts.
    pub fn focus(&self, key: &str) -> Result<(), String> {
        let (title, minutes) = {
            let s = self.state();
            if !s.settings.on("focus") {
                return Err("module_off".into());
            }
            let items = s.snapshot.as_ref().and_then(|x| x.today.as_ref()).map(|t| &t.items);
            let i = items.and_then(|l| l.iter().find(|i| i.key == key)).ok_or("not_found")?;
            (modules::title(s.settings.lang, i), i.minutes)
        };
        let before = self.focus_do(focus::Do::Stop);
        self.state().focus = Some(Focus::new(key, &title, minutes, clock()));
        self.keep();
        // The new one runs, even if Orbit did not take the old one.
        before.or_else(|e| if e == "not_found" { Ok(()) } else { Err(e) })
    }

    pub fn focus_do(&self, what: focus::Do) -> Result<(), String> {
        let now = clock();
        let ended = {
            let mut s = self.state();
            let f = s.focus.as_mut().ok_or("not_found")?;
            match what {
                focus::Do::Pause => f.pause(now),
                focus::Do::Resume => f.resume(now),
                focus::Do::More => f.more(now),
                focus::Do::Done | focus::Do::Stop => {}
            }
            if matches!(what, focus::Do::Done | focus::Do::Stop) { s.focus.take() } else { None }
        };
        let Some(f) = ended else {
            self.keep();
            return Ok(());
        };
        let done = what == focus::Do::Done;
        let told = f.report(now, done).map_or(Ok(()), |r| self.act("focus", r).map(drop));
        if done {
            let can = {
                let s = self.state();
                let items = s.snapshot.as_ref().and_then(|x| x.today.as_ref()).map(|t| &t.items);
                items.is_some_and(|l| l.iter().any(|i| i.key == f.key && i.can_done)) && modules::allowed(&s.settings, "mark")
            };
            if can {
                self.act("mark", json!({ "key": f.key, "action": "done" }))?;
            }
        }
        self.keep();
        told
    }

    /// The computer slept from `at` on, and nobody worked then.
    pub fn slept(&self, at: i64) {
        if let Some(f) = self.state().focus.as_mut().filter(|f| f.running()) {
            f.pause(at);
        }
    }

    /// Whether this computer should be kept awake now.
    pub fn stay_awake(&self, battery: Option<(u8, bool)>) -> bool {
        let mut s = self.state();
        let runs = s.runs_here();
        if runs == 0 {
            s.let_sleep = false; // that was for the runs that have ended
        }
        // A rule keeps it awake without a run, but not against a low battery.
        let low = battery.is_some_and(|(left, draining)| draining && left < awake::LOW);
        s.awake = awake::wanted(s.settings.on("awake"), s.let_sleep, runs, battery) || (s.ruled.awake && !low);
        s.awake
    }

    /// Whether the lid may be closed right now. While it is kept awake anyway, and on
    /// battery only when the owner said so and there is enough of it. Ready mode needs no run,
    /// and never runs from the battery.
    pub fn lid_awake(&self, battery: Option<(u8, bool)>) -> bool {
        let s = self.state();
        let draining = battery.is_some_and(|(_, draining)| draining);
        let spent = battery.is_some_and(|(left, draining)| draining && (!s.settings.lid_battery || left < awake::LOW));
        s.settings.lid && ((s.awake && !spent) || (s.settings.lid_ready && !draining))
    }

    /// Looks which rules hold, with what the computer says now.
    pub fn rule(&self, temp: Option<f32>, free: Option<u64>, battery: bool) {
        let mut s = self.state();
        let now = clock();
        let meeting = s.snapshot.iter().filter_map(|x| x.today.as_ref()).flat_map(|t| &t.events).any(|e| modules::rules::meets(e.from, e.to, now));
        let agent = s.link["runs"].as_array().is_some_and(|r| !r.is_empty());
        let facts = modules::rules::Facts { agent, battery, temp, free, meeting };
        s.ruled = if s.settings.on("rules") { modules::rules::effects(&s.settings.rules, &facts) } else { Default::default() };
    }

    /// Mentions a meeting again in a few minutes, but before it starts.
    pub fn snooze_meeting(&self, id: String, from: i64) {
        let now = clock();
        let mut s = self.state();
        s.snoozed.retain(|_, u| *u > now);
        // Too close to put off, so it only leaves the screen.
        if let Some(until) = modules::today::snooze(from, now) {
            s.snoozed.insert(id, until);
        }
    }

    pub fn let_sleep(&self, on: bool) {
        self.state().let_sleep = on;
        self.kick();
    }

    /// Hides the names after a break. Returns whether that changed.
    pub fn away(&self, idle: u64) -> bool {
        let mut s = self.state();
        s.active = idle < AWAY;
        let hide = s.settings.hide_after > 0 && idle >= s.settings.hide_after;
        let news = hide && !s.hidden;
        s.hidden |= hide;
        news
    }

    /// Changes that were not sent. They would be lost, so the owner is told before quitting.
    pub fn unsent(&self) -> usize {
        let s = self.state();
        // With the vault they are still there after a start.
        if s.settings.keep { 0 } else { s.waits() }
    }
}

/// The item of Today or Hub that this takes off the list.
fn hides(op: &str, args: &Value) -> Option<String> {
    let key = args["key"].as_str()?;
    match op {
        "mark" if matches!(args["action"].as_str(), Some("done" | "later" | "tomorrow")) => Some(key.into()),
        "tocard" => Some(key.into()),
        "snooze" => Some(format!("attention:{key}")),
        _ => None,
    }
}

impl State {
    pub fn waits(&self) -> usize {
        self.queue.len() + self.refused.len()
    }

    fn restore(&mut self, k: Kept, now: i64) {
        if now - k.read_at < OLD && k.raw.is_object() {
            self.snapshot = serde_json::from_value(k.raw.clone()).ok();
            self.raw = if self.snapshot.is_some() { k.raw } else { Value::Null };
            self.read_at = k.read_at;
        }
        // Starting the app again is no way around the break.
        self.hidden = k.hidden || (self.settings.hide_after > 0 && now - k.saved_at >= self.settings.hide_after as i64);
        self.gone = k.queue.iter().filter_map(|q| hides(&q.op, &q.args)).collect();
        (self.queue, self.refused, self.last, self.closed) = (k.queue, k.refused, k.last, k.closed);
        self.book.noted = k.noted.into_iter().collect();
        self.inbox = k.inbox;
        self.checked_at = k.checked_at;
        self.snoozed = k.snoozed.into_iter().filter(|x| x.1 > now).collect();
        self.paused_until = k.paused_until;
        self.focus = k.focus;
        // It did not run while the app was closed.
        if let Some(f) = self.focus.as_mut().filter(|f| f.running() && now - k.saved_at > 60) {
            f.pause(k.saved_at);
        }
    }

    fn runs_here(&self) -> usize {
        self.link["runs"].as_array().map_or(0, Vec::len)
    }

    /// A new card without a board goes to the first one. While titles are hidden, the page that
    /// makes the card knows no boards. False when no board is known yet.
    fn give_board(&self, op: &str, args: &mut Value) -> bool {
        if op != "card" || args["board"].as_str().is_some_and(|b| !b.is_empty()) {
            return true;
        }
        let Some(s) = &self.snapshot else { return false };
        args["board"] = s.today.as_ref().and_then(|t| t.boards.first()).map_or("", |b| &b.id).into();
        true
    }

    /// Drops what was dealt with on another computer.
    fn apply(&mut self, acks: &[String]) {
        for id in acks {
            crate::inbox::read(&mut self.inbox, Some(id));
            self.cards.retain(|c| c.note.id != *id);
            if let Some(meeting) = id.strip_prefix("meeting:")
                && !self.closed.iter().any(|c| c == meeting)
            {
                self.closed.push(meeting.into());
            }
        }
    }

    /// Takes what was dealt with out of the snapshot.
    fn prune(&mut self) {
        if self.gone.is_empty() {
            return;
        }
        let gone = std::mem::take(&mut self.gone);
        if let Some(t) = self.snapshot.as_mut().and_then(|s| s.today.as_mut()) {
            let before = t.items.len();
            t.items.retain(|i| !gone.contains(&i.key));
            t.total = t.total.saturating_sub(before - t.items.len());
            self.raw["today"]["total"] = t.total.into();
        }
        if let Some(items) = self.raw["today"]["items"].as_array_mut() {
            items.retain(|i| !i["key"].as_str().is_some_and(|k| gone.contains(k)));
        }
        if let Some(needs) = self.raw["hub"]["needs"].as_array_mut() {
            needs.retain(|i| !i["key"].as_str().is_some_and(|k| gone.contains(&format!("attention:{k}"))));
        }
        self.gone = gone;
    }

    pub fn now(&self) -> Now<'_> {
        Now {
            at: clock(),
            lang: self.settings.lang,
            reach: &self.reach,
            hidden: self.hidden,
            snapshot: self.snapshot.as_ref(),
            here: if self.settings.on("open") { &self.here } else { &[] },
            closed: &self.closed,
            on_hub: self.on_hub,
            waiting: self.link["waiting"] == true,
            focus: self.focus.as_ref(),
            update: self.update.as_ref().filter(|u| u.stage != Stage::Busy).map(|u| u.version.as_str()),
            fan: self.fan.filter(|_| self.settings.on("fans")),
            read_at: self.read_at,
            zone: crate::os::zone(clock()),
            lead: self.settings.notify.meeting_lead,
            counts: self.settings.bar_meeting,
            snoozed: &self.snoozed,
        }
    }

    /// What the pages get. While titles are hidden it has counts and no names.
    pub fn view(&self) -> Value {
        let count = |f: fn(&Snapshot) -> usize| self.snapshot.as_ref().map_or(0, f);
        let names = !self.hidden;
        json!({
            "reach": self.reach, "hidden": self.hidden, "read_at": self.read_at,
            "counts": {
                "today": count(|s| s.today.as_ref().map_or(0, |t| t.total)),
                "asks": count(|s| s.agents.as_ref().map_or(0, |a| a.asks.len())),
                "problems": count(|s| s.hub.problems),
            },
            "snapshot": if names { self.raw.clone() } else { Value::Null },
            "trees": if names { json!(self.trees) } else { json!([]) },
            "focus": self.focus.as_ref().map(|f| json!({
                "key": if names { &f.key } else { "" }, "title": if names { &f.title } else { "" },
                "left": f.left(clock()), "worked": f.seconds(clock()) / 60, "planned": f.planned, "running": f.running(),
            })),
            "inbox": crate::inbox::view(&self.inbox, clock(), self.hidden, self.settings.notify.names),
            "paused_until": if self.paused_until > clock() { self.paused_until } else { 0 },
            "update": self.update, "queued": self.queue.len(), "refused": if names { json!(self.refused) } else { json!([]) },
            "link": self.link, "stuck": self.stuck, "awake": self.awake, "sleeps": self.let_sleep, "settings": self.settings,
        })
    }
}

#[cfg(test)]
pub mod tests_support {
    use super::*;
    struct Nothing;
    impl Vault for Nothing {
        fn load(&self) -> Option<Vec<u8>> {
            None
        }
        fn save(&self, _: &[u8]) -> bool {
            true
        }
        fn clear(&self) {}
    }
    /// A core with no orbit-link.
    pub fn core(name: &str) -> Core {
        let file = std::env::temp_dir().join(format!("orbit-{name}-{}.json", std::process::id()));
        let _ = std::fs::remove_file(&file);
        Core::new(file, Box::new(Nothing), Box::new(|_, _| Err("stopped".into())))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    #[derive(Clone, Default)]
    struct Memory(Arc<Mutex<Option<Vec<u8>>>>);
    impl Vault for Memory {
        fn load(&self) -> Option<Vec<u8>> {
            self.0.lock().unwrap().clone()
        }
        fn save(&self, b: &[u8]) -> bool {
            *self.0.lock().unwrap() = Some(b.to_vec());
            true
        }
        fn clear(&self) {
            *self.0.lock().unwrap() = None;
        }
    }

    /// A made-up orbit-link: `up` says whether Orbit is reachable.
    struct Fake {
        up: Mutex<bool>,
        refuse: Mutex<Option<&'static str>>,
        got: Mutex<Vec<(String, Value)>>,
        settings: PathBuf,
    }

    fn setup(name: &str) -> (Arc<Fake>, Core) {
        setup_with(name, Memory::default())
    }

    fn setup_with(name: &str, vault: Memory) -> (Arc<Fake>, Core) {
        let settings = std::env::temp_dir().join(format!("orbit-core-{}-{name}.json", std::process::id()));
        let f = Arc::new(Fake { up: Mutex::new(true), refuse: Mutex::default(), got: Mutex::default(), settings: settings.clone() });
        let g = f.clone();
        let core = Core::new(
            settings,
            Box::new(vault),
            Box::new(move |op, args| match op {
                "status" => Ok(json!({ "connected": *g.up.lock().unwrap(), "paused": false, "runs": [{ "card": "c_3" }] })),
                "trees" => Ok(json!({ "trees": [{ "card": "c_1", "dir": "/secret/dir" }] })),
                "orbit" if !*g.up.lock().unwrap() => Err("offline".into()),
                "orbit" => {
                    let op = args["op"].as_str().unwrap().to_string();
                    if let Some(code) = *g.refuse.lock().unwrap() {
                        return Err(code.into());
                    }
                    if op != "state" {
                        g.got.lock().unwrap().push((op, args["args"].clone()));
                        return Ok(json!({}));
                    }
                    Ok(
                        json!({ "now": 5, "rev": 1, "today": { "total": 2, "items": [{ "key": "card:c_1", "title": "Secret plan", "minutes": 30 }, { "key": "attention:x", "title": "Down" }], "events": [], "boards": [{ "id": "b_1" }] },
                        "hub": { "problems": 1, "needs": [{ "key": "x", "title": "Down" }] }, "agents": null }),
                    )
                }
                _ => Err("bad_request".into()),
            }),
        );
        (f, core)
    }

    fn keys(c: &Core) -> Vec<String> {
        c.state().view()["snapshot"]["today"]["items"].as_array().unwrap().iter().map(|i| i["key"].as_str().unwrap().into()).collect()
    }

    #[test]
    fn a_change_made_offline_waits_and_is_sent_once() {
        let (f, c) = setup("queue");
        c.look();
        assert_eq!(c.state().reach, Reach::Live);
        *f.up.lock().unwrap() = false;
        c.look();
        assert_eq!(c.state().reach, Reach::Offline);
        assert_eq!(c.act("mark", json!({ "key": "card:c_1", "action": "later" })), Ok(json!({ "queued": true })));
        assert_eq!(c.act("card", json!({ "title": "Idea" })), Ok(json!({ "queued": true })));
        assert_eq!((keys(&c), c.state().waits()), (vec!["attention:x".to_string()], 2));
        // An answer that arrives late could be about another question.
        assert_eq!(c.act("answer", json!({})), Err("offline".into()));
        assert_eq!(c.act("stop", json!({})), Err("offline".into()));
        *f.up.lock().unwrap() = true;
        c.look();
        c.look();
        assert_eq!(f.got.lock().unwrap().iter().map(|x| x.0.as_str()).collect::<Vec<_>>(), ["mark", "card"]);
        assert_eq!(c.state().waits(), 0);
    }

    #[test]
    fn a_card_from_before_the_first_look_gets_a_board() {
        let (f, c) = setup("board");
        *f.up.lock().unwrap() = false;
        c.act("card", json!({ "title": "Idea" })).unwrap();
        *f.up.lock().unwrap() = true;
        c.look();
        assert_eq!(c.state().waits(), 1);
        c.look();
        assert_eq!(f.got.lock().unwrap()[0].1, json!({ "title": "Idea", "board": "b_1" }));
    }

    #[test]
    fn undo_of_something_unsent_never_reaches_orbit() {
        let (f, c) = setup("undo");
        c.look();
        *f.up.lock().unwrap() = false;
        c.act("mark", json!({ "key": "card:c_1", "action": "done" })).unwrap();
        c.act("mark", json!({ "key": "card:c_1", "action": "undo" })).unwrap();
        *f.up.lock().unwrap() = true;
        c.look();
        assert!(f.got.lock().unwrap().is_empty());
    }

    #[test]
    fn what_orbit_refuses_is_kept_for_the_owner() {
        let (f, c) = setup("refused");
        c.look();
        *f.up.lock().unwrap() = false;
        c.act("card", json!({ "title": "Idea" })).unwrap();
        *f.up.lock().unwrap() = true;
        *f.refuse.lock().unwrap() = Some("board_archived");
        c.look();
        let kept = c.state().view()["refused"][0].clone();
        assert_eq!((kept["args"]["title"].as_str(), kept["code"].as_str()), (Some("Idea"), Some("board_archived")));
        *f.refuse.lock().unwrap() = None;
        c.settle(kept["id"].as_u64().unwrap(), true);
        c.look();
        assert_eq!((c.state().waits(), f.got.lock().unwrap().len()), (0, 1));
    }

    #[test]
    fn hidden_titles_do_not_leave_the_core() {
        let (_, c) = setup("hidden");
        c.look();
        assert!(!c.away(299));
        assert!(c.away(300));
        assert!(!c.away(1000));
        let v = c.state().view();
        assert_eq!(v["counts"], json!({ "today": 2, "asks": 0, "problems": 1 }));
        assert!(!v.to_string().contains("Secret plan") && !v.to_string().contains("/secret"));
    }

    #[test]
    fn taking_the_access_back_removes_what_was_read() {
        let (f, c) = setup("access");
        c.look();
        *f.refuse.lock().unwrap() = Some("desk_off");
        c.look();
        let s = c.state();
        assert_eq!(s.reach, Reach::Refused("desk_off".into()));
        assert!(!s.view().to_string().contains("Secret plan"));
        assert_eq!(s.view()["reach"], "desk_off");
    }

    #[test]
    fn a_module_that_is_off_asks_nothing() {
        let (f, c) = setup("off");
        c.save(Settings { off: vec!["capture".into()], ..Default::default() }).unwrap();
        assert_eq!(c.act("card", json!({ "title": "x" })), Err("module_off".into()));
        assert_eq!(c.act("approve", json!({})), Err("module_off".into()));
        assert!(f.got.lock().unwrap().is_empty());
        std::fs::remove_file(&f.settings).unwrap();
    }

    #[test]
    fn a_snoozed_problem_leaves_both_lists() {
        let (_, c) = setup("snooze");
        c.look();
        c.act("snooze", json!({ "key": "x" })).unwrap();
        assert_eq!(keys(&c), ["card:c_1"]);
        assert_eq!(c.state().view()["snapshot"]["hub"]["needs"], json!([]));
    }

    #[test]
    fn the_lid_follows_the_switch_and_the_power() {
        let (_, c) = setup("lid");
        c.look();
        assert!(c.stay_awake(None) && !c.lid_awake(None));
        c.state().settings.lid = true;
        assert!(c.lid_awake(None) && c.lid_awake(Some((50, false))));
        assert!(!c.lid_awake(Some((50, true))));
        c.state().settings.lid_battery = true;
        assert!(c.lid_awake(Some((50, true))) && !c.lid_awake(Some((19, true))));
        c.let_sleep(true);
        c.stay_awake(None);
        assert!(!c.lid_awake(None));
        // Ready mode needs no run, only the switch and the charger.
        c.state().settings.lid_ready = true;
        assert!(c.lid_awake(None) && c.lid_awake(Some((50, false))));
        assert!(!c.lid_awake(Some((90, true))));
        c.state().settings.lid = false;
        assert!(!c.lid_awake(None));
    }

    #[test]
    fn let_it_sleep_lasts_until_the_runs_end() {
        let (_, c) = setup("sleep");
        c.look();
        assert!(c.stay_awake(None));
        c.let_sleep(true);
        assert!(!c.stay_awake(None));
        c.state().link["runs"] = json!([]);
        assert!(!c.stay_awake(None));
        c.state().link["runs"] = json!([{}]);
        assert!(c.stay_awake(None));
    }

    #[test]
    fn what_waits_and_the_last_today_survive_a_restart() {
        let v = Memory::default();
        let (f, c) = setup_with("kept", v.clone());
        c.look();
        *f.up.lock().unwrap() = false;
        c.act("mark", json!({ "key": "card:c_1", "action": "later" })).unwrap();
        c.keep();
        let (g, d) = setup_with("kept", v.clone());
        *g.up.lock().unwrap() = false;
        d.look();
        assert_eq!((keys(&d), d.state().waits()), (vec!["attention:x".to_string()], 1));
        *g.up.lock().unwrap() = true;
        d.look();
        assert_eq!((d.state().waits(), g.got.lock().unwrap()[0].0.as_str()), (0, "mark"));
        // Titles that were hidden stay hidden.
        d.away(300);
        d.keep();
        let (g, d) = setup_with("kept", v.clone());
        assert!(d.state().hidden && !d.state().view().to_string().contains("Secret plan"));
        // Orbit took the access back, so nothing of it stays on this computer.
        *g.refuse.lock().unwrap() = Some("desk_off");
        d.look();
        d.keep();
        assert!(!String::from_utf8(v.load().unwrap()).unwrap().contains("Secret plan"));
        d.save(Settings { keep: false, ..Default::default() }).unwrap();
        d.keep();
        assert_eq!(v.load(), None);
        std::fs::remove_file(&g.settings).unwrap();
    }

    #[test]
    fn an_old_today_is_not_shown_after_a_start() {
        let mut s = State { settings: Settings { hide_after: 0, ..Default::default() }, ..Default::default() };
        let k = |read_at| Kept { raw: json!({ "now": 1 }), read_at, saved_at: read_at, focus: Some(Focus::new("k", "t", 25, read_at - 120)), ..Default::default() };
        s.restore(k(1000), 1000 + OLD);
        assert!(s.snapshot.is_none());
        s.restore(k(1000), 5000);
        assert!(s.snapshot.is_some());
        assert_eq!(s.focus.as_ref().map(|f| (f.running(), f.seconds(9000))), Some((false, 120)));
    }

    #[test]
    fn the_timer_reports_to_orbit_once() {
        let (f, c) = setup("focus");
        c.look();
        assert_eq!(c.focus("card:nothing"), Err("not_found".into()));
        c.focus("card:c_1").unwrap();
        let back = |c: &Core, s: i64| c.state().focus.as_mut().unwrap().resume_at(clock() - s);
        back(&c, 600);
        assert_eq!(c.state().view()["focus"]["title"], "Secret plan");
        // Too short to count, and the one before it is told.
        c.focus("attention:x").unwrap();
        assert_eq!(f.got.lock().unwrap()[0].0, "focus");
        assert_eq!(f.got.lock().unwrap()[0].1["minutes"], 10);
        c.focus_do(focus::Do::Stop).unwrap();
        assert_eq!(f.got.lock().unwrap().len(), 1);
        *f.up.lock().unwrap() = false;
        c.focus("card:c_1").unwrap();
        back(&c, 120);
        c.focus_do(focus::Do::Done).unwrap();
        assert_eq!(c.state().waits(), 1);
        assert_eq!(c.focus_do(focus::Do::Pause), Err("not_found".into()));
    }
}
