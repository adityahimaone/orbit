//! What needs the owner, what agents do, and how devices and apps are.
use super::*;
use crate::{
    model::{card_href, harness_name},
    say,
};
use serde_json::json;

pub const MODULE: Module = Module { id: "hub", scope: Scope::Writes, ops: &["snooze", "answer", "stop"], say, bar, notes, ..super::MODULE };

fn say(n: &Now) -> Option<Say> {
    if *n.reach != Reach::Live {
        return None;
    }
    let s = n.snapshot?;
    if let Some(a) = s.agents.as_ref().and_then(|a| a.asks.first()) {
        let who = harness_name(&a.harness);
        return Some(Say { rank: 30, text: say!(n.lang, "{who} asks", "{who} bertanya", who = who), calls: true });
    }
    if s.hub.urgent > 0 {
        return Some(Say { rank: 40, text: say!(n.lang, "{n} down", "{n} rusak", n = s.hub.urgent), calls: true });
    }
    let runs = s.agents.as_ref().map_or(0, |a| a.active.len());
    (runs > 0).then(|| Say { rank: 50, text: if runs > 1 { say!(n.lang, "{n} runs", "{n} run", n = runs) } else { "1 run".into() }, calls: false })
}

fn answers(a: &crate::model::Ask) -> Vec<Key> {
    let few = if a.quick() { &a.options[..] } else { &[] };
    few.iter()
        .take(4)
        .enumerate()
        .map(|(i, o)| Key::new(o.clone(), if i == 0 { Look::Main } else { Look::Plain }, Press::Orbit("answer", json!({ "card": a.card, "run": a.run, "options": [o] }))))
        .collect()
}

fn notes(n: &Now, out: &mut Vec<Note>) {
    let Some(s) = n.snapshot else { return };
    for a in s.agents.iter().flat_map(|a| &a.asks) {
        let plain = say!(n.lang, "{who} asks", "{who} bertanya", who = harness_name(&a.harness));
        // When not all answers fit, a part of them would mislead.
        let keys = if a.options.len() <= 3 && s.access != "read" { answers(a) } else { vec![] };
        out.push(Note { id: format!("ask:{}", a.run), title: plain.clone(), plain, body: short(&a.question, 200), keys, open: Press::HubTab });
    }
}

fn bar(n: &Now) -> Option<Bar> {
    if *n.reach != Reach::Live {
        return None;
    }
    let agents = n.snapshot?.agents.as_ref()?;
    let open = |href: String| Key::new(say!(n.lang, "Open", "Buka"), Look::Plain, Press::Go(href));
    if let Some(a) = agents.asks.first() {
        let mut keys = answers(a);
        keys.push(open(a.href()));
        return Some(Bar { rank: 20, title: short(&a.question, 60), note: harness_name(&a.harness).into(), keys });
    }
    let r = agents.active.first()?;
    let m = ((n.at - r.at) / 60).max(0);
    let stop = Key::new(say!(n.lang, "Hold to stop", "Tahan untuk stop"), Look::Hold, Press::Orbit("stop", json!({ "card": r.card })));
    Some(Bar { rank: if n.on_hub { 30 } else { 60 }, title: short(&r.title, 48), note: format!("{}, {m} min", harness_name(&r.harness)), keys: vec![open(card_href(&r.board, &r.card)), stop] })
}
