//! Staying awake with the lid closed is a lease: the app asks again and again, and it ends by
//! itself when the app is gone or the processor gets hot.

/// The longest one request lasts.
pub const MOST: u64 = 120;
/// With the lid closed the heat does not get out. Above this the Mac may sleep.
pub const HOT: f32 = 90.0;
/// After heat, it stays off until the processor is this cool.
const COOL: f32 = 75.0;

#[derive(Default, Debug)]
pub struct Lease {
    until: u64,
    hot: bool,
}

impl Lease {
    pub fn hear(&mut self, now: u64, seconds: u64) {
        self.until = if seconds == 0 { 0 } else { now + seconds.min(MOST) };
    }

    /// Whether sleep is held off now.
    pub fn holds(&mut self, now: u64, temp: Option<f32>) -> bool {
        if let Some(t) = temp {
            self.hot = t >= HOT || (self.hot && t > COOL);
        }
        now < self.until && !self.hot
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ends_by_itself_and_with_heat() {
        let mut l = Lease::default();
        assert!(!l.holds(0, None));
        l.hear(10, 90);
        assert!(l.holds(99, Some(60.0)) && !l.holds(100, Some(60.0)));
        l.hear(100, 10_000);
        assert!(l.holds(100 + MOST - 1, None) && !l.holds(100 + MOST, None));
        l.hear(300, 90);
        assert!(!l.holds(301, Some(91.0)));
        assert!(!l.holds(302, Some(80.0)), "not before it has cooled down");
        assert!(l.holds(303, Some(70.0)));
        l.hear(304, 0);
        assert!(!l.holds(304, Some(70.0)));
    }
}
