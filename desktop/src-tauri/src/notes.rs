//! Decides which notifications are new, and which are over.
use crate::{
    core::Core,
    modules::{self, Note, Reach},
    os,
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

pub fn update(app: &tauri::AppHandle, core: &Core) {
    let (new, over) = {
        let mut s = core.state();
        let on = s.settings.on("notify");
        os::notify::ready(app, on);
        // Without a connection nobody knows whether an old question still waits.
        if !on || s.reach != Reach::Live {
            return;
        }
        let now = modules::notes(&s.settings, &s.now());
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
