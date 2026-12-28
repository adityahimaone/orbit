//! Orbit Link on this computer: whether it works, and changes of link.json that wait for a yes.
use super::*;
use crate::say;

pub const MODULE: Module = Module { id: "link", scope: Scope::Access, say, ..super::MODULE };

fn say(n: &Now) -> Option<Say> {
    let text = match n.reach {
        Reach::Live | Reach::Starting => return None,
        Reach::Paused => say!(n.lang, "Paused", "Dijeda"),
        Reach::Refused(_) => say!(n.lang, "No access", "Tanpa akses"),
        Reach::Offline | Reach::Stopped => "Offline".into(),
    };
    Some(Say { rank: 10, text, calls: false })
}
