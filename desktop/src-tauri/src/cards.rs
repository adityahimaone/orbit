//! Notifications as cards that grow out of the icon in the status bar. They are one window, which
//! never takes the keyboard and is gone when the last card is. How they move is in src/Cards.tsx.
use crate::{
    core::{Core, State, clock},
    modules::{self, Key, Look, Note, Press},
    press,
    settings::Kind,
    windows,
};
use serde_json::{Value, json};
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager};

/// More are only counted.
const SHOWN: usize = 3;
/// What was not looked at in this many cards is old.
const MOST: usize = 20;

pub struct Card {
    /// Of this card. The same meeting gets another one after a snooze.
    id: u64,
    pub note: Note,
}

/// The first goes on top.
fn rank(k: Kind) -> u8 {
    match k {
        Kind::Approval => 0,
        Kind::Meeting => 1,
        Kind::Ask => 2,
        Kind::Alert => 3,
        _ => 4,
    }
}

/// Seconds until a card leaves by itself. None: at its own time.
fn stay(n: &Note) -> Option<u32> {
    match n.kind {
        _ if n.until.is_some() => None,
        // The agent goes on waiting, so the card does too.
        Kind::Ask => None,
        Kind::Alert => Some(12),
        _ => Some(8),
    }
}

fn tone(k: &Key) -> &'static str {
    match &k.press {
        Press::Orbit("deny", _) => "danger",
        _ if k.look == Look::Main => "primary",
        _ => "plain",
    }
}

pub fn add(core: &Core, note: Note) {
    let mut s = core.state();
    s.cards.retain(|c| c.note.id != note.id);
    s.last_card += 1;
    let id = s.last_card;
    s.cards.push(Card { id, note });
    s.cards.sort_by_key(|c| (rank(c.note.kind), std::cmp::Reverse(c.id)));
    s.cards.truncate(MOST);
}

/// Cards say what is true now: names go after a break, and what has run out leaves.
pub fn refresh(s: &mut State, now: &[Note], at: i64) {
    s.cards.retain(|c| c.note.until.is_none_or(|u| u > at));
    let (hidden, set) = (s.hidden, s.settings.clone());
    for c in &mut s.cards {
        c.note = match now.iter().find(|n| n.id == c.note.id) {
            Some(n) => n.clone(),
            None => modules::dress(&set, hidden, c.note.clone()),
        };
    }
}

pub fn view(s: &State) -> Value {
    let card = |c: &Card| {
        let n = &c.note;
        json!({
            "id": c.id, "kind": n.kind, "title": n.title, "body": n.body, "at": n.at, "until": n.until, "stay": stay(n),
            "keys": n.keys.iter().map(|k| json!({ "label": k.label, "tone": tone(k) })).collect::<Vec<_>>(),
        })
    };
    json!({ "cards": s.cards.iter().take(SHOWN).map(card).collect::<Vec<_>>(), "more": s.cards.len().saturating_sub(SHOWN), "hidden": s.hidden })
}

/// Makes the window when there is something to show, and tells its page what that is.
pub fn sync(app: &AppHandle) {
    let core = app.state::<Arc<Core>>();
    let (view, any, looking) = {
        let s = core.state();
        (view(&s), !s.cards.is_empty(), s.looking)
    };
    let there = app.get_webview_window("cards").is_some();
    if there {
        let _ = app.emit_to("cards", "cards", view);
    }
    if any || there {
        let a = app.clone();
        let _ = app.run_on_main_thread(move || windows::cards(&a, any, looking));
    }
}

/// A button of a card, or the card itself. It leaves with that.
pub fn act(app: &AppHandle, core: &Core, id: u64, key: Option<usize>) {
    let (press, dealt) = {
        let mut s = core.state();
        let Some(at) = s.cards.iter().position(|c| c.id == id) else { return };
        let n = s.cards.remove(at).note;
        crate::inbox::read(&mut s.inbox, Some(&n.id));
        // A snooze is for this computer only.
        let snooze = key.and_then(|i| n.keys.get(i)).is_some_and(|k| matches!(k.press, Press::SnoozeMeeting { .. }));
        let dealt = (!snooze).then(|| n.id.clone());
        // The names may have been hidden a moment ago, and with them the buttons.
        let n = modules::dress(&s.settings, s.hidden, n);
        let press = match key {
            Some(i) => n.keys.get(i).map_or(n.open, |k| k.press.clone()),
            None => n.open,
        };
        (press, dealt)
    };
    if let Some(id) = dealt {
        core.ack(&id);
    }
    if press != Press::Nothing {
        press::act(app, press);
    }
    sync(app);
}

/// It left by itself, or was pushed away. A meeting that was pushed away stays away.
pub fn gone(app: &AppHandle, core: &Core, id: u64) {
    core.state().cards.retain(|c| c.id != id);
    sync(app);
}

/// Shows one made-up card, whatever the settings say.
pub fn test(app: &AppHandle, core: &Core) {
    let note = {
        let s = core.state();
        modules::dress(&s.settings, s.hidden, crate::notes::sample(s.settings.lang, Kind::Meeting, clock()))
    };
    add(core, note);
    sync(app);
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::tests_support::core;

    fn titles(c: &Core) -> Vec<String> {
        view(&c.state())["cards"].as_array().unwrap().iter().map(|x| x["title"].as_str().unwrap().into()).collect()
    }

    #[test]
    fn the_most_pressing_is_on_top_and_three_are_enough() {
        let c = core("cards");
        for (kind, id) in [(Kind::Run, "r"), (Kind::Alert, "a"), (Kind::Meeting, "m"), (Kind::Run, "r2"), (Kind::Approval, "p"), (Kind::Alert, "a")] {
            add(&c, Note::new(kind, id, id.into(), Press::Today));
        }
        assert_eq!(titles(&c), ["p", "m", "a"]);
        assert_eq!(view(&c.state())["more"], 2);
    }

    #[test]
    fn a_card_loses_its_names_after_a_break_and_leaves_in_time() {
        let c = core("cards-hidden");
        add(&c, Note { title: "Secret".into(), body: "Secret".into(), until: Some(50), ..Note::new(Kind::Meeting, "m", "A meeting".into(), Press::Today) });
        add(&c, Note { title: "Secret".into(), ..Note::new(Kind::Run, "r", "Done".into(), Press::Today) });
        c.state().hidden = true;
        refresh(&mut c.state(), &[], 40);
        assert_eq!(titles(&c), ["A meeting", "Done"]);
        assert!(!view(&c.state()).to_string().contains("Secret"));
        assert_eq!(c.state().cards[1].note.open, Press::Unlock);
        refresh(&mut c.state(), &[], 50);
        assert_eq!(titles(&c), ["Done"]);
    }
}
