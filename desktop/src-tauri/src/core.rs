//! Holds what the app knows, asks orbit-link for news, and passes on what the owner does.
//! It knows nothing of windows, so all of it can be tested.
use crate::{
    model::Snapshot,
    modules::{self, Now, Reach, awake},
    settings::Settings,
};
use serde::Serialize;
use serde_json::{Value, json};
use std::{
    collections::{HashSet, VecDeque},
    path::PathBuf,
    sync::{Condvar, Mutex, MutexGuard},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

type Ask = Box<dyn Fn(&str, Value) -> Result<Value, String> + Send + Sync>;

const MAX_QUEUE: usize = 50;
/// These can be sent later without surprise. An answer or a stop can not: by then it is about something else.
const LATER: [&str; 3] = ["mark", "snooze", "card"];

#[derive(Serialize, Clone, Debug, PartialEq)]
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
    pub closed: Vec<String>,
    pub on_hub: bool,
    pub looking: bool,
    kick: bool,
}

pub struct Core {
    state: Mutex<State>,
    bell: Condvar,
    file: PathBuf,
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
    pub fn new(file: PathBuf, ask: Ask) -> Core {
        let state = State { settings: Settings::load(&file), ..Default::default() };
        Core { state: Mutex::new(state), bell: Condvar::new(), file, ask }
    }

    pub fn state(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(|e| e.into_inner())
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

    fn orbit(&self, op: &str, args: Value) -> Result<Value, String> {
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
            let (rev, at, lang) = {
                let s = self.state();
                let known = s.snapshot.as_ref().filter(|_| s.gone.is_empty());
                (known.map(|x| x.rev), known.map(|x| x.now), s.settings.lang)
            };
            match self.orbit("state", json!({ "rev": rev, "at": at, "lang": lang })) {
                Ok(v) => news = Some(v),
                Err(code) if unsent(&code) || code == "link_lost" || code == "no_answer" || code == "too_busy" => reach = Reach::Offline,
                Err(code) => reach = Reach::Refused(code),
            }
        }
        let mut s = self.state();
        s.link = link.unwrap_or(Value::Null);
        s.trees = trees.and_then(|t| t["trees"].as_array().cloned()).unwrap_or_default();
        s.here = s.trees.iter().filter_map(|t| t["card"].as_str().map(String::from)).collect();
        if let Reach::Refused(_) = reach {
            // The owner took the access back, so what was read before goes too.
            s.raw = Value::Null;
            s.snapshot = None;
        }
        if let Some(v) = news {
            s.read_at = clock();
            if v["same"] != true {
                match serde_json::from_value(v.clone()) {
                    Ok(x) => {
                        // Cards that waited for the name of a board can go now.
                        s.kick |= s.snapshot.is_none() && !s.queue.is_empty();
                        s.snapshot = Some(x);
                        s.raw = v;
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
        s.settings = next;
        drop(s);
        self.kick();
        Ok(())
    }

    /// Whether this computer should be kept awake now.
    pub fn stay_awake(&self, battery: Option<(u8, bool)>) -> bool {
        let mut s = self.state();
        let runs = s.runs_here();
        if runs == 0 {
            s.let_sleep = false; // that was for the runs that have ended
        }
        s.awake = awake::wanted(s.settings.on("awake"), s.let_sleep, runs, battery);
        s.awake
    }

    pub fn let_sleep(&self, on: bool) {
        self.state().let_sleep = on;
        self.kick();
    }

    /// Hides the names after a break. Returns whether that changed.
    pub fn away(&self, idle: u64) -> bool {
        let mut s = self.state();
        let hide = s.settings.hide_after > 0 && idle >= s.settings.hide_after;
        let news = hide && !s.hidden;
        s.hidden |= hide;
        news
    }

    /// Changes that were not sent. They are only in memory, so the owner is told before quitting.
    pub fn unsent(&self) -> usize {
        let s = self.state();
        s.queue.len() + s.refused.len()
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
            "queued": self.queue.len(), "refused": if names { json!(self.refused) } else { json!([]) },
            "link": self.link, "awake": self.awake, "sleeps": self.let_sleep, "settings": self.settings,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    /// A made-up orbit-link: `up` says whether Orbit is reachable.
    struct Fake {
        up: Mutex<bool>,
        refuse: Mutex<Option<&'static str>>,
        got: Mutex<Vec<(String, Value)>>,
        settings: PathBuf,
    }

    fn setup(name: &str) -> (Arc<Fake>, Core) {
        let settings = std::env::temp_dir().join(format!("orbit-core-{}-{name}.json", std::process::id()));
        let f = Arc::new(Fake { up: Mutex::new(true), refuse: Mutex::default(), got: Mutex::default(), settings: settings.clone() });
        let g = f.clone();
        let core = Core::new(
            settings,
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
                        json!({ "now": 5, "rev": 1, "today": { "total": 2, "items": [{ "key": "card:c_1", "title": "Secret plan" }, { "key": "attention:x", "title": "Down" }], "events": [], "boards": [{ "id": "b_1" }] },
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
        assert_eq!((keys(&c), c.unsent()), (vec!["attention:x".to_string()], 2));
        // An answer that arrives late could be about another question.
        assert_eq!(c.act("answer", json!({})), Err("offline".into()));
        assert_eq!(c.act("stop", json!({})), Err("offline".into()));
        *f.up.lock().unwrap() = true;
        c.look();
        c.look();
        assert_eq!(f.got.lock().unwrap().iter().map(|x| x.0.as_str()).collect::<Vec<_>>(), ["mark", "card"]);
        assert_eq!(c.unsent(), 0);
    }

    #[test]
    fn a_card_from_before_the_first_look_gets_a_board() {
        let (f, c) = setup("board");
        *f.up.lock().unwrap() = false;
        c.act("card", json!({ "title": "Idea" })).unwrap();
        *f.up.lock().unwrap() = true;
        c.look();
        assert_eq!(c.unsent(), 1);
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
        assert_eq!((c.unsent(), f.got.lock().unwrap().len()), (0, 1));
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
}
