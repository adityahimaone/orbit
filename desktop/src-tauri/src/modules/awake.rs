//! Keeps this computer awake while an agent works on it.
use super::*;

pub const MODULE: Module = Module { id: "awake", scope: Scope::Runs, ..super::MODULE };

/// Below this charge the computer may sleep anyway.
pub const LOW: u8 = 20;

pub fn wanted(on: bool, let_sleep: bool, runs: usize, battery: Option<(u8, bool)>) -> bool {
    on && !let_sleep && runs > 0 && !battery.is_some_and(|(left, draining)| draining && left < LOW)
}

#[cfg(test)]
mod tests {
    use super::wanted;

    #[test]
    fn only_while_an_agent_works_and_there_is_power() {
        assert!(wanted(true, false, 1, None));
        assert!(wanted(true, false, 1, Some((10, false))));
        assert!(wanted(true, false, 1, Some((20, true))));
        assert!(!wanted(true, false, 1, Some((19, true))));
        assert!(!wanted(true, false, 0, None));
        assert!(!wanted(true, true, 1, None));
        assert!(!wanted(false, false, 1, None));
    }
}
