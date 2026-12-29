//! What the fans should do, and when it is macOS's turn again. Runs inside the root helper, so
//! that it holds even when the app hangs or is gone.
use crate::smc::{self, Keys};
use serde::{Deserialize, Serialize};

/// Temperature in °C, speed as a share between the slowest and the fastest the fan can do.
pub type Curve = Vec<(f32, f32)>;

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(tag = "mode", rename_all = "lowercase")]
pub enum Want {
    /// macOS decides. Where every failure ends.
    #[default]
    Auto,
    Manual {
        rpm: u32,
    },
    Burst,
    Curve {
        points: Curve,
    },
}

pub fn preset(name: &str) -> Option<Curve> {
    Some(match name {
        "quiet" => vec![(55.0, 0.0), (70.0, 0.2), (80.0, 0.5), (90.0, 1.0)],
        "balanced" => vec![(50.0, 0.0), (65.0, 0.35), (75.0, 0.65), (85.0, 1.0)],
        "cool" => vec![(40.0, 0.25), (55.0, 0.55), (65.0, 0.8), (75.0, 1.0)],
        _ => return None,
    })
}

/// Between two points it goes in a straight line; outside them it stays.
pub fn on_curve(points: &Curve, t: f32) -> f32 {
    let mut before: Option<(f32, f32)> = None;
    for &(x, y) in points {
        if t <= x {
            return match before {
                Some((a, b)) if x > a => b + (y - b) * (t - a) / (x - a),
                _ => y,
            }
            .clamp(0.0, 1.0);
        }
        before = Some((x, y));
    }
    before.map_or(1.0, |b| b.1).clamp(0.0, 1.0)
}

/// A curve that a slip of the hand cannot turn into a silent, hot Mac.
pub fn sound(points: &Curve) -> bool {
    (2..=8).contains(&points.len()) && points.iter().all(|&(t, s)| (20.0..=110.0).contains(&t) && (0.0..=1.0).contains(&s)) && points.windows(2).all(|w| w[0].0 < w[1].0 && w[0].1 <= w[1].1)
}

/// Above this for this long, a speed below the maximum is handed back to macOS.
pub const CEILING: f32 = 95.0;
const CEILING_SECONDS: u64 = 10;
/// Without a word from the app for this long, macOS decides again.
pub const SILENCE: u64 = 10;
/// How long the newer chips may take to let go of a fan.
const UNLOCK_TRIES: u32 = 100;

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Gave {
    /// The processor got too hot for the chosen speed.
    Hot,
    /// The app went quiet.
    Silent,
    /// The timer of full burst ran out.
    Time,
    /// The SMC did not take the speed.
    Refused,
    /// No temperature could be read, so a chosen speed would be blind.
    Blind,
}

#[derive(Default)]
pub struct Governor {
    pub want: Want,
    until: Option<u64>,
    heard: u64,
    hot_since: Option<u64>,
    held: bool,
    pub gave: Option<Gave>,
}

impl Governor {
    /// The app says what it wants. It says it again every few seconds.
    pub fn hear(&mut self, now: u64, want: Want, seconds: Option<u64>) -> bool {
        if matches!(&want, Want::Curve { points } if !sound(points)) {
            return false;
        }
        self.heard = now;
        if want != self.want {
            self.until = seconds.map(|s| now + s.min(3600));
            self.gave = None;
            self.hot_since = None;
            self.want = want;
        }
        true
    }

    pub fn left(&self, now: u64) -> Option<u64> {
        self.until.map(|u| u.saturating_sub(now))
    }

    /// Looks at the clock and the temperature and sets the fans. Called every second or two.
    pub fn tick(&mut self, smc: &dyn Keys, now: u64, temp: Option<f32>, wait: &dyn Fn()) {
        if self.want != Want::Auto {
            let why = if now.saturating_sub(self.heard) > SILENCE {
                Some(Gave::Silent)
            } else if self.until.is_some_and(|u| now >= u) {
                Some(Gave::Time)
            } else if self.want != Want::Burst && temp.is_none() {
                Some(Gave::Blind)
            } else if self.want != Want::Burst && temp.is_some_and(|t| t >= CEILING) {
                let since = *self.hot_since.get_or_insert(now);
                (now - since >= CEILING_SECONDS).then_some(Gave::Hot)
            } else {
                self.hot_since = None;
                None
            };
            if why.is_some() {
                self.give_back(smc);
                self.gave = why;
                return;
            }
        }
        if self.want == Want::Auto {
            if self.held {
                self.give_back(smc);
            }
            return;
        }
        for (i, fan) in smc::fans(smc).iter().enumerate() {
            if fan.max == 0 || fan.max < fan.min {
                continue;
            }
            let span = (fan.max - fan.min) as f32;
            let rpm = match &self.want {
                Want::Manual { rpm } => (*rpm).clamp(fan.min, fan.max),
                Want::Burst => fan.max,
                Want::Curve { points } => fan.min + (span * on_curve(points, temp.unwrap_or(CEILING))) as u32,
                Want::Auto => continue,
            };
            self.held = true;
            if !take(smc, i, wait) || !smc.set(&format!("F{i}Tg"), rpm as f32) {
                self.give_back(smc);
                self.gave = Some(Gave::Refused);
                return;
            }
        }
    }

    /// macOS decides again.
    pub fn give_back(&mut self, smc: &dyn Keys) {
        for i in 0..smc::fans(smc).len() {
            smc.set(&format!("F{i}Md"), 0.0);
        }
        if smc.number("Ftst") == Some(1.0) {
            smc.set("Ftst", 0.0);
        }
        self.held = false;
        self.want = Want::Auto;
        self.until = None;
        self.hot_since = None;
    }
}

/// Puts one fan in our hands. The newer chips refuse until `Ftst` is set and a moment passed.
fn take(smc: &dyn Keys, fan: usize, wait: &dyn Fn()) -> bool {
    let md = format!("F{fan}Md");
    if smc.number(&md) == Some(1.0) || smc.set(&md, 1.0) {
        return true;
    }
    if !smc.set("Ftst", 1.0) {
        return false;
    }
    (0..UNLOCK_TRIES).any(|_| {
        wait();
        smc.set(&md, 1.0)
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::smc::tests::Fake;

    fn run(g: &mut Governor, f: &Fake, now: u64, temp: f32) {
        g.tick(f, now, Some(temp), &|| {});
    }
    fn fan(f: &Fake) -> (Option<f32>, Option<f32>) {
        (f.number("F0Md"), f.number("F0Tg"))
    }

    #[test]
    fn manual_is_kept_within_the_fan_and_burst_is_the_maximum() {
        let (f, mut g) = (Fake::new(), Governor::default());
        g.hear(0, Want::Manual { rpm: 100 }, None);
        run(&mut g, &f, 1, 60.0);
        assert_eq!(fan(&f), (Some(1.0), Some(1200.0)));
        g.hear(2, Want::Manual { rpm: 99_000 }, None);
        run(&mut g, &f, 2, 60.0);
        assert_eq!(fan(&f), (Some(1.0), Some(6000.0)));
        g.hear(3, Want::Auto, None);
        run(&mut g, &f, 3, 60.0);
        assert_eq!(f.number("F0Md"), Some(0.0));
    }

    #[test]
    fn every_failure_ends_in_auto() {
        type Case = (u64, Option<f32>, Want, Option<u64>, Gave);
        let cases: [Case; 3] =
            [(SILENCE + 1, Some(60.0), Want::Burst, None, Gave::Silent), (5, Some(60.0), Want::Burst, Some(5), Gave::Time), (1, None, Want::Manual { rpm: 2000 }, None, Gave::Blind)];
        for (at, temp, want, seconds, why) in cases {
            let (f, mut g) = (Fake::new(), Governor::default());
            g.hear(0, want, seconds);
            run(&mut g, &f, 0, 60.0);
            g.tick(&f, at, temp, &|| {});
            assert_eq!((g.want.clone(), g.gave, f.number("F0Md")), (Want::Auto, Some(why), Some(0.0)), "{why:?}");
        }
    }

    #[test]
    fn too_hot_for_a_chosen_speed_but_burst_stays() {
        let (f, mut g) = (Fake::new(), Governor::default());
        for t in 0..=12 {
            g.hear(t, Want::Manual { rpm: 1500 }, None);
            run(&mut g, &f, t, 97.0);
            if g.gave.is_some() {
                break;
            }
        }
        assert_eq!(g.gave, Some(Gave::Hot));
        let mut g = Governor::default();
        for t in 0..30 {
            g.hear(t, Want::Burst, None);
            run(&mut g, &f, t, 99.0);
        }
        assert_eq!((g.gave, fan(&f)), (None, (Some(1.0), Some(6000.0))));
    }

    #[test]
    fn a_locked_fan_is_unlocked_and_locked_again_after() {
        let f = Fake { locked: true, ..Fake::new() };
        let mut g = Governor::default();
        g.hear(0, Want::Burst, None);
        run(&mut g, &f, 0, 50.0);
        assert_eq!((f.number("Ftst"), f.number("F0Md")), (Some(1.0), Some(1.0)));
        g.give_back(&f);
        assert_eq!((f.number("Ftst"), f.number("F0Md")), (Some(0.0), Some(0.0)));
    }

    #[test]
    fn a_refusal_is_said() {
        let f = Fake::new();
        f.values.borrow_mut().remove("F0Tg");
        let mut g = Governor::default();
        g.hear(0, Want::Burst, None);
        run(&mut g, &f, 0, 50.0);
        assert_eq!((g.gave, f.number("F0Md")), (Some(Gave::Refused), Some(0.0)));
    }

    #[test]
    fn curves() {
        let c = preset("balanced").unwrap();
        assert_eq!([30.0, 50.0, 65.0, 70.0, 99.0].map(|t| (on_curve(&c, t) * 100.0).round()), [0.0, 0.0, 35.0, 50.0, 100.0]);
        assert!(["quiet", "balanced", "cool"].iter().all(|p| sound(&preset(p).unwrap())));
        assert!(!sound(&vec![(50.0, 0.5), (60.0, 0.2)]) && !sound(&vec![(50.0, 0.5)]) && !sound(&vec![(50.0, 0.0), (50.0, 1.0)]));
        let mut g = Governor::default();
        assert!(!g.hear(0, Want::Curve { points: vec![] }, None));
    }
}
