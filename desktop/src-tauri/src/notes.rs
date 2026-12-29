//! Decides which notifications are new, and which are over.
use crate::{
    core::Core,
    modules::{self, Note, Press, Reach},
    os, say,
    settings::When,
    words::Lang,
};
use std::collections::HashSet;

/// The new ones, and the ids of those that no longer count.
fn news(now: Vec<Note>, noted: &mut HashSet<String>, quiet: bool) -> (Vec<Note>, Vec<String>) {
    let ids: HashSet<_> = now.iter().map(|n| n.id.clone()).collect();
    let over: Vec<_> = noted.difference(&ids).cloned().collect();
    let new = now.into_iter().filter(|n| !noted.contains(&n.id) && !quiet).collect();
    *noted = ids;
    (new, over)
}

fn told(lang: Lang, when: When, hidden: bool) -> Note {
    let (id, title) = match when {
        When::Agent => ("agent", say!(lang, "An agent works on this computer", "Agen sedang bekerja di komputer ini")),
        When::Battery => ("battery", say!(lang, "On battery now", "Sekarang memakai baterai")),
        When::Hot => ("hot", say!(lang, "The processor is hot", "Prosesor panas")),
        When::Disk => ("disk", say!(lang, "The disk is almost full", "Disk hampir penuh")),
        When::Meeting => ("meeting", say!(lang, "A meeting starts soon", "Rapat segera mulai")),
    };
    let open = if hidden { Press::Unlock } else { Press::Today };
    Note { id: format!("rule:{id}"), plain: title.clone(), title, body: String::new(), keys: vec![], open }
}

pub fn update(app: &tauri::AppHandle, core: &Core) {
    let (new, over) = {
        let mut s = core.state();
        let on = s.settings.on("notify");
        os::notify::ready(app, on);
        // Without a connection nobody knows whether an old question still waits.
        if !on || s.reach != Reach::Live {
            return;
        }
        // A rule holds them back. They come when it ends.
        if s.ruled.hush {
            return;
        }
        let mut now = modules::notes(&s.settings, &s.now());
        now.extend(s.ruled.tell.iter().map(|&when| told(s.settings.lang, when, s.hidden)));
        let quiet = s.looking; // it is on screen already
        news(now, &mut s.noted, quiet)
    };
    os::notify::clear(&over);
    for n in new {
        os::notify::post(app, n);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::modules::{Press, tests};

    #[test]
    fn each_one_is_shown_once_until_it_is_over() {
        let note = |id: &str| Note { id: id.into(), plain: String::new(), title: String::new(), body: String::new(), keys: vec![], open: Press::Today };
        let ids = |v: &[Note]| v.iter().map(|n| n.id.clone()).collect::<Vec<_>>();
        let mut noted = HashSet::new();
        assert_eq!(ids(&news(vec![note("a")], &mut noted, false).0), ["a"]);
        let (new, over) = news(vec![note("a"), note("b")], &mut noted, false);
        assert_eq!((ids(&new), over), (vec!["b".to_string()], vec![]));
        let (new, over) = news(vec![note("b"), note("c")], &mut noted, true);
        assert_eq!((new.len(), over), (0, vec!["a".to_string()]));
        // Seen in the popover, so it is not told again.
        assert!(news(vec![note("c")], &mut noted, false).0.is_empty());
    }

    #[test]
    fn tells_what_the_browser_would() {
        let mut s = tests::snapshot();
        s.approvals = serde_json::from_value(
            serde_json::json!([{ "id": "a1", "agent": "Muse", "tool": "vercel/deploy", "until": 1100, "href": "/tools?approval=a1" }, { "id": "a2", "agent": "Muse", "tool": "x/y", "until": 1000 }]),
        )
        .unwrap();
        s.hub.needs = serde_json::from_value(serde_json::json!([{ "key": "apps:down", "severity": "danger", "title": "Vault is down" }, { "key": "w", "severity": "warn", "title": "Old" }])).unwrap();
        let agents = s.agents.as_mut().unwrap();
        agents.asks.clear();
        agents.ended = serde_json::from_value(serde_json::json!([{ "run": "r1", "card": "c_9", "board": "b", "title": "Tidy up", "harness": "codex", "state": "failed" }])).unwrap();
        let (reach, here) = (Reach::Live, ["c_9".to_string()]);
        let told = |s: &crate::model::Snapshot| {
            let now = modules::Now { here: &here, ..tests::now(s, &reach) };
            modules::notes(&Default::default(), &now).into_iter().map(|n| (n.id, n.title, n.keys.into_iter().map(|k| k.label).collect::<Vec<_>>().join(","))).collect::<Vec<_>>()
        };
        let line = |a: &str, b: &str, c: &str| (a.to_string(), b.to_string(), c.to_string());
        let mut want =
            vec![line("approval:a1", "Muse waits for your approval", "Review,Deny"), line("need:apps:down", "Something is broken", "Open"), line("ended:r1", "Codex failed", "Review,Open here")];
        assert_eq!(told(&s), want);
        s.access = "read".into();
        want[0].2 = "Review".into();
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
