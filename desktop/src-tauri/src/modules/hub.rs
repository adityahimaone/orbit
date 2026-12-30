//! What needs the owner, what agents do, and how devices and apps are.
use super::*;
use crate::{
    model::{Approval, card_href, harness_name},
    say,
    settings::Kind,
};
use serde_json::json;

pub const MODULE: Module = Module { id: "hub", scope: Scope::Writes, ops: &["snooze", "answer", "stop", "deny"], say, bar, notes, ..super::MODULE };

/// The module of Orbit that lists what renews.
const RENEWAL: &str = "renewal";

fn say(n: &Now) -> Option<Say> {
    if *n.reach != Reach::Live {
        return None;
    }
    let s = n.snapshot?;
    if let Some(a) = open(n).next() {
        return Some(Say { rank: 28, text: say!(n.lang, "{who} waits", "{who} menunggu", who = short(&a.agent, 16)), calls: true });
    }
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

/// Approvals that did not run out since Orbit was read.
fn open<'a>(n: &Now<'a>) -> impl Iterator<Item = &'a Approval> {
    let at = n.at;
    n.snapshot.into_iter().flat_map(|s| &s.approvals).filter(move |a| a.until > at)
}

/// A yes is given in Orbit, where the arguments are. A no can be given from here.
fn decide(n: &Now, a: &Approval, look: Look) -> Vec<Key> {
    let mut keys = vec![Key::new(say!(n.lang, "Review", "Tinjau"), Look::Main, Press::Go(a.href.clone()))];
    if n.snapshot.is_some_and(|s| s.access != "read") {
        keys.push(Key::new(
            if look == Look::Hold { say!(n.lang, "Hold to deny", "Tahan untuk tolak") } else { say!(n.lang, "Deny", "Tolak") },
            look,
            Press::Orbit("deny", json!({ "approval": a.id })),
        ));
    }
    keys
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
    for a in open(n).take(3) {
        let plain = say!(n.lang, "An agent waits for your approval", "Agent menunggu persetujuanmu");
        let title = say!(n.lang, "{who} waits for your approval", "{who} menunggu persetujuanmu", who = short(&a.agent, 40));
        out.push(Note {
            title,
            body: short(&a.tool, 120),
            keys: decide(n, a, Look::Plain),
            until: Some(a.until),
            ..Note::new(Kind::Approval, format!("approval:{}", a.id), plain, Press::Go(a.href.clone()))
        });
    }
    let open = |x: &crate::model::Need| Key::new(say!(n.lang, "Open", "Buka"), Look::Main, Press::Go(x.href.clone()));
    // An approval is among the problems too, but was told above.
    for x in s.hub.needs.iter().filter(|x| x.severity == "danger" && x.module != RENEWAL && !x.key.starts_with("tools:approval:")).take(3) {
        let plain = say!(n.lang, "Something is broken", "Ada yang rusak");
        let mut keys = vec![open(x)];
        if s.access != "read" {
            keys.push(Key::new(say!(n.lang, "Later", "Nanti"), Look::Plain, Press::Orbit("snooze", json!({ "key": x.key }))));
        }
        out.push(Note { body: short(&x.title, 200), keys, ..Note::new(Kind::Alert, format!("need:{}", x.key), plain, Press::HubTab) });
    }
    for x in s.hub.needs.iter().filter(|x| x.module == RENEWAL).take(3) {
        let plain = say!(n.lang, "Something renews soon", "Ada yang segera diperpanjang");
        out.push(Note { body: short(&x.title, 200), keys: vec![open(x)], ..Note::new(Kind::Renewal, format!("renewal:{}", x.key), plain, Press::Go(x.href.clone())) });
    }
    for r in s.agents.iter().flat_map(|a| &a.ended) {
        let who = harness_name(&r.harness);
        let plain = if r.state == "failed" { say!(n.lang, "{who} failed", "{who} gagal", who = who) } else { say!(n.lang, "{who} is done", "{who} selesai", who = who) };
        let mut keys = vec![Key::new(say!(n.lang, "Review", "Tinjau"), Look::Main, Press::Go(card_href(&r.board, &r.card)))];
        if n.here.contains(&r.card) {
            keys.push(Key::new(say!(n.lang, "Open here", "Buka di sini"), Look::Plain, Press::OpenHere(r.card.clone())));
        }
        out.push(Note { body: short(&r.title, 200), keys, ..Note::new(Kind::Run, format!("ended:{}", r.run), plain, Press::Go(card_href(&r.board, &r.card))) });
    }
    for a in s.agents.iter().flat_map(|a| &a.asks) {
        let plain = say!(n.lang, "{who} asks", "{who} bertanya", who = harness_name(&a.harness));
        // When not all answers fit, a part of them would mislead.
        let keys = if a.options.len() <= 3 && s.access != "read" { answers(a) } else { vec![] };
        out.push(Note { body: short(&a.question, 200), keys, ..Note::new(Kind::Ask, format!("ask:{}", a.run), plain, Press::HubTab) });
    }
}

fn bar(n: &Now) -> Option<Bar> {
    if *n.reach != Reach::Live {
        return None;
    }
    if let Some(a) = open(n).next() {
        return Some(Bar { rank: 18, title: short(&a.tool, 60), note: short(&a.agent, 24), keys: decide(n, a, Look::Hold) });
    }
    let agents = n.snapshot?.agents.as_ref()?;
    let link = |href: String| Key::new(say!(n.lang, "Open", "Buka"), Look::Plain, Press::Go(href));
    if let Some(a) = agents.asks.first() {
        let mut keys = answers(a);
        keys.push(link(a.href()));
        return Some(Bar { rank: 20, title: short(&a.question, 60), note: harness_name(&a.harness).into(), keys });
    }
    let r = agents.active.first()?;
    let m = ((n.at - r.at) / 60).max(0);
    let stop = Key::new(say!(n.lang, "Hold to stop", "Tahan untuk stop"), Look::Hold, Press::Orbit("stop", json!({ "card": r.card })));
    Some(Bar { rank: if n.on_hub { 30 } else { 60 }, title: short(&r.title, 48), note: format!("{}, {m} min", harness_name(&r.harness)), keys: vec![link(card_href(&r.board, &r.card)), stop] })
}
