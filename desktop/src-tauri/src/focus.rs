//! The timer for one item of Today.
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

/// Minutes that "more time" adds.
pub const MORE: i64 = 10;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Focus {
    pub key: String,
    pub title: String,
    pub started: i64,
    /// Minutes.
    pub planned: i64,
    /// Seconds that were counted before the last start.
    worked: i64,
    /// Runs since then. None: paused.
    since: Option<i64>,
}

#[derive(Deserialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Do {
    Pause,
    Resume,
    More,
    /// The work is done.
    Done,
    /// Enough for now. The time still counts.
    Stop,
}

impl Focus {
    pub fn new(key: &str, title: &str, minutes: i64, now: i64) -> Focus {
        Focus { key: key.into(), title: title.into(), started: now, planned: minutes.clamp(5, 480), worked: 0, since: Some(now) }
    }
    pub fn running(&self) -> bool {
        self.since.is_some()
    }
    pub fn seconds(&self, now: i64) -> i64 {
        self.worked + self.since.map_or(0, |s| (now - s).max(0))
    }
    /// Whole minutes left, 0 when the time is up.
    pub fn left(&self, now: i64) -> i64 {
        ((self.planned * 60 - self.seconds(now)).max(0) + 59) / 60
    }
    pub fn pause(&mut self, now: i64) {
        self.worked = self.seconds(now);
        self.since = None;
    }
    pub fn resume(&mut self, now: i64) {
        self.since.get_or_insert(now);
    }
    #[cfg(test)]
    pub fn resume_at(&mut self, at: i64) {
        self.since = Some(at);
    }
    /// From now on, whether it was over or not.
    pub fn more(&mut self, now: i64) {
        self.planned = self.planned.max(self.seconds(now) / 60) + MORE;
        self.resume(now);
    }
    /// What Orbit gets, or None when it was too short to say anything.
    pub fn report(&self, now: i64, done: bool) -> Option<Value> {
        let minutes = (self.seconds(now) + 30) / 60;
        (minutes > 0).then(|| json!({ "key": self.key, "started": self.started, "minutes": minutes.min(480), "done": done }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counts_only_while_it_runs() {
        let mut f = Focus::new("card:c_1", "Plan", 25, 1000);
        assert_eq!((f.left(1000), f.left(1000 + 61), f.left(1000 + 25 * 60)), (25, 24, 0));
        f.pause(1000 + 600);
        assert_eq!((f.running(), f.left(9000)), (false, 15));
        f.resume(10_000);
        f.resume(10_500);
        assert_eq!(f.left(10_000 + 300), 10);
        assert_eq!(f.report(10_300, true).unwrap(), json!({ "key": "card:c_1", "started": 1000, "minutes": 15, "done": true }));
        // Long after its end, "more" starts at now.
        f.more(10_000 + 50 * 60);
        assert_eq!(f.left(10_000 + 50 * 60), 10);
        assert_eq!(Focus::new("a", "", 0, 0).planned, 5);
        assert_eq!(Focus::new("a", "", 25, 0).report(20, false), None);
    }
}
