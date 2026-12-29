//! "When this, do that", with fixed lists of both. A rule only does what a button of the app
//! can do too: a fan speed, staying awake, holding notifications, or saying something.
use super::*;
use crate::settings::{FanMode, Rule, Then, When};

pub const MODULE: Module = Module { id: "rules", scope: Scope::Runs, ..super::MODULE };

/// The processor counts as hot from here.
const HOT: f32 = 85.0;
/// The disk counts as full below this many bytes.
const FULL: u64 = 10_000_000_000;
/// A meeting counts from this many seconds before it starts.
const SOON: i64 = 300;

/// What is true on this computer now.
#[derive(Default, Clone, Copy)]
pub struct Facts {
    pub agent: bool,
    pub battery: bool,
    pub temp: Option<f32>,
    pub free: Option<u64>,
    pub meeting: bool,
}

/// What the rules that hold ask for together.
#[derive(Default, Clone, PartialEq, Debug)]
pub struct Effects {
    /// The first fan rule that holds.
    pub fan: Option<FanMode>,
    pub awake: bool,
    /// Notifications wait.
    pub hush: bool,
    pub tell: Vec<When>,
}

pub fn meets(from: i64, to: i64, now: i64) -> bool {
    now >= from - SOON && now < to
}

pub fn holds(when: When, f: &Facts) -> bool {
    match when {
        When::Agent => f.agent,
        When::Battery => f.battery,
        When::Hot => f.temp.is_some_and(|t| t >= HOT),
        When::Disk => f.free.is_some_and(|b| b < FULL),
        When::Meeting => f.meeting,
    }
}

pub fn effects(rules: &[Rule], f: &Facts) -> Effects {
    let mut e = Effects::default();
    for r in rules.iter().filter(|r| r.on && holds(r.when, f)) {
        match r.then {
            Then::Quiet => e.fan = e.fan.or(Some(FanMode::Quiet)),
            Then::Balanced => e.fan = e.fan.or(Some(FanMode::Balanced)),
            Then::Cool => e.fan = e.fan.or(Some(FanMode::Cool)),
            Then::Awake => e.awake = true,
            Then::Hush => e.hush = true,
            Then::Tell => e.tell.push(r.when),
        }
    }
    e
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_rules_that_hold_and_are_on_count() {
        let rule = |when, then, on| Rule { when, then, on };
        let rules = [
            rule(When::Agent, Then::Cool, true),
            rule(When::Agent, Then::Quiet, true),
            rule(When::Meeting, Then::Hush, true),
            rule(When::Disk, Then::Tell, true),
            rule(When::Battery, Then::Awake, false),
        ];
        let f = Facts { agent: true, battery: true, free: Some(1), ..Default::default() };
        assert_eq!(effects(&rules, &f), Effects { fan: Some(FanMode::Cool), tell: vec![When::Disk], ..Default::default() });
        assert!(meets(1000, 2000, 700) && !meets(1000, 2000, 699) && !meets(1000, 2000, 2000));
    }
}
