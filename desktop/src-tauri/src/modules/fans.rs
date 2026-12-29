//! The fans. What is wanted is decided here; the root helper carries it out and takes it back
//! when anything goes wrong.
use super::*;
use crate::{
    say,
    settings::{Fan, FanMode},
};
use orbit_care::fans::{Want, preset};

pub const MODULE: Module = Module { id: "fans", scope: Scope::Root, bar, mac_only: true, ..super::MODULE };

/// The keys on the Touch Bar, when nothing else has something to say.
fn bar(n: &Now) -> Option<Bar> {
    let f = n.fan?;
    let key = |label: String, mode| Key::new(label, if f.mode == mode { Look::Main } else { Look::Plain }, Press::Fan(mode));
    let title = match f.temp {
        Some(t) => format!("{t:.0}° {} rpm", f.rpm),
        None => format!("{} rpm", f.rpm),
    };
    Some(Bar {
        rank: 45,
        title,
        note: say!(n.lang, "Fan", "Kipas"),
        keys: vec![key("Auto".into(), FanMode::Auto), key(say!(n.lang, "Cool", "Sejuk"), FanMode::Cool), key(say!(n.lang, "Burst", "Penuh"), FanMode::Burst)],
    })
}

/// The mode that counts now. A choice of the owner wins over the rules; the rules only replace
/// macOS's own control.
pub fn mode(f: &Fan, agent_works: bool, on_battery: bool) -> FanMode {
    if f.mode != FanMode::Auto {
        return f.mode;
    }
    f.agent.filter(|_| agent_works).or(f.battery.filter(|_| on_battery)).unwrap_or_default()
}

pub fn want(f: &Fan, mode: FanMode) -> Want {
    let curve = |name| preset(name).map_or(Want::Auto, |points| Want::Curve { points });
    match mode {
        FanMode::Auto => Want::Auto,
        FanMode::Manual => Want::Manual { rpm: f.rpm },
        FanMode::Burst => Want::Burst,
        FanMode::Quiet => curve("quiet"),
        FanMode::Balanced => curve("balanced"),
        FanMode::Cool => curve("cool"),
        FanMode::Custom => Want::Curve { points: f.custom.clone() },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_choice_wins_over_a_rule() {
        let mut f = Fan { agent: Some(FanMode::Cool), battery: Some(FanMode::Quiet), ..Default::default() };
        assert_eq!(mode(&f, true, true), FanMode::Cool);
        assert_eq!(mode(&f, false, true), FanMode::Quiet);
        assert_eq!(mode(&f, false, false), FanMode::Auto);
        f.mode = FanMode::Manual;
        assert_eq!(want(&f, mode(&f, true, true)), Want::Manual { rpm: 3000 });
    }
}
