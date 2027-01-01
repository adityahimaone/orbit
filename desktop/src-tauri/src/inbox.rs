//! Every notification, kept until the owner has dealt with it, whether or not the system showed it.
use crate::{
    modules::{Note, Press},
    settings::Kind,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::HashSet;

/// Older ones are thrown away.
const DAYS: i64 = 30;
const MOST: usize = 200;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Entry {
    pub id: String,
    pub kind: Kind,
    /// The title without a name, for after a break.
    plain: String,
    title: String,
    body: String,
    /// The address of the meeting or page, if it has one.
    link: String,
    /// When it came.
    pub at: i64,
    /// When the thing itself begins.
    starts: Option<i64>,
    pub read: bool,
    /// The thing is over, or put off.
    over: bool,
}

/// These stay unread until the owner deals with them. The rest is only history.
fn waits(k: Kind) -> bool {
    matches!(k, Kind::Meeting | Kind::Approval | Kind::Ask | Kind::Alert | Kind::Renewal)
}

fn link(n: &Note) -> String {
    let of = |p: &Press| if let Press::Go(to) = p { Some(to.clone()) } else { None };
    n.keys.iter().find_map(|k| of(&k.press)).or_else(|| of(&n.open)).unwrap_or_default()
}

impl Entry {
    fn from(n: &Note, at: i64) -> Entry {
        let read = !waits(n.kind);
        Entry { id: n.id.clone(), kind: n.kind, plain: n.plain.clone(), title: n.title.clone(), body: n.body.clone(), link: link(n), at, starts: n.at, read, over: false }
    }

    /// Where a click leads.
    pub fn open(&self) -> Press {
        if !self.link.is_empty() {
            return Press::Go(self.link.clone());
        }
        match self.kind {
            Kind::Meeting | Kind::Focus | Kind::Computer | Kind::Run => Press::Today,
            Kind::Approval => Press::Go("/tools".into()),
            Kind::Ask | Kind::Alert | Kind::Renewal => Press::HubTab,
            Kind::App => Press::Window("computer"),
        }
    }
}

/// Takes in what can be told now. `gone` says whether an id that is not in it is really over.
pub fn record(all: &mut Vec<Entry>, now: &[Note], at: i64, gone: impl Fn(&str) -> bool) {
    let ids: HashSet<&str> = now.iter().map(|n| n.id.as_str()).collect();
    for e in all.iter_mut().filter(|e| !e.over && !ids.contains(e.id.as_str()) && gone(&e.id)) {
        e.over = true;
        // Answered or fixed elsewhere: nothing is left to do. A meeting that passed was missed.
        e.read |= e.kind != Kind::Meeting;
    }
    for n in now.iter().filter(|n| !n.id.starts_with("test:") && n.id != "waited") {
        match all.iter().position(|e| e.id == n.id) {
            // It came back, after a snooze or because it happened again.
            Some(i) if all[i].over => {
                all.remove(i);
                all.push(Entry::from(n, at));
            }
            // Names may have changed or come back.
            Some(i) => {
                let e = &mut all[i];
                if n.title != n.plain {
                    (e.title, e.body, e.link) = (n.title.clone(), n.body.clone(), link(n));
                }
                e.starts = n.at;
            }
            None => all.push(Entry::from(n, at)),
        }
    }
    trim(all, at);
}

fn trim(all: &mut Vec<Entry>, at: i64) {
    all.retain(|e| at - e.at < DAYS * 86_400);
    // The read ones go first.
    while all.len() > MOST {
        let i = all.iter().position(|e| e.read).unwrap_or(0);
        all.remove(i);
    }
}

pub fn read(all: &mut [Entry], id: Option<&str>) {
    all.iter_mut().filter(|e| id.is_none_or(|id| e.id == id)).for_each(|e| e.read = true);
}

#[cfg(test)]
fn unread(all: &[Entry]) -> usize {
    all.iter().filter(|e| !e.read).count()
}

/// The newest first. Without names while titles are hidden.
pub fn view(all: &[Entry], at: i64, hidden: bool, names: bool) -> Value {
    let row = |e: &Entry| {
        let bare = hidden || !names;
        json!({
            "id": e.id, "kind": e.kind, "title": if bare { &e.plain } else { &e.title }, "body": if bare { "" } else { &e.body },
            "at": e.at, "read": e.read,
            "missed": !e.read && e.kind == Kind::Meeting && e.starts.is_some_and(|s| s <= at),
            "link": !bare && !e.link.is_empty(),
        })
    };
    json!(all.iter().rev().map(row).collect::<Vec<_>>())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn note(id: &str, kind: Kind) -> Note {
        Note::new(kind, id, id.into(), Press::Today)
    }

    #[test]
    fn a_meeting_stays_unread_and_an_answered_question_does_not() {
        let mut all = vec![];
        let now = [Note { at: Some(100), ..note("meeting:a", Kind::Meeting) }, note("ask:1", Kind::Ask), note("ended:1", Kind::Run), note("test:1", Kind::Meeting)];
        record(&mut all, &now, 50, |_| true);
        assert_eq!((all.len(), unread(&all)), (3, 2));
        record(&mut all, &[], 200, |_| true);
        assert_eq!(unread(&all), 1);
        assert_eq!(view(&all, 200, false, true)[2]["missed"], true);
        read(&mut all, Some("meeting:a"));
        assert_eq!(unread(&all), 0);
    }

    #[test]
    fn nothing_is_over_while_nobody_can_know() {
        let mut all = vec![];
        record(&mut all, &[note("ask:1", Kind::Ask)], 1, |_| true);
        record(&mut all, &[], 2, |_| false);
        assert_eq!(unread(&all), 1);
    }

    #[test]
    fn what_comes_again_after_a_snooze_is_new() {
        let mut all = vec![];
        let n = [note("meeting:a", Kind::Meeting)];
        record(&mut all, &n, 1, |_| true);
        read(&mut all, None);
        record(&mut all, &n, 2, |_| true);
        assert_eq!(unread(&all), 0);
        record(&mut all, &[], 3, |_| true);
        record(&mut all, &n, 4, |_| true);
        assert_eq!((all.len(), unread(&all)), (1, 1));
    }

    #[test]
    fn hidden_titles_stay_out_and_old_ones_leave() {
        let mut all = vec![];
        record(&mut all, &[Note { title: "Secret".into(), body: "Secret".into(), ..note("meeting:a", Kind::Meeting) }], 1, |_| true);
        assert!(!view(&all, 1, true, true).to_string().contains("Secret"));
        record(&mut all, &[], 1 + DAYS * 86_400, |_| true);
        assert!(all.is_empty());
    }
}
