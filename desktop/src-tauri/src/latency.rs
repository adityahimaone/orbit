//! How long the dropdown takes from the click to something on screen. Kept on this computer only.
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{collections::VecDeque, fs, path::PathBuf, sync::Mutex, time::Instant};

/// The newest openings that are counted.
const KEPT: usize = 200;

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
pub struct Sample {
    /// The window had to be made.
    pub cold: bool,
    /// Milliseconds from the click until its page had something to show.
    pub ms: u32,
    /// The page did not answer in time, and the window was shown without it.
    pub late: bool,
}

#[derive(Default)]
struct Inner {
    pending: Option<(Instant, bool)>,
    samples: VecDeque<Sample>,
    file: PathBuf,
}

#[derive(Default)]
pub struct Latency(Mutex<Inner>);

impl Latency {
    pub fn load(file: PathBuf) -> Latency {
        let samples = fs::read(&file).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        Latency(Mutex::new(Inner { pending: None, samples, file }))
    }

    fn inner(&self) -> std::sync::MutexGuard<'_, Inner> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// A click asks for the dropdown. A second one before it is there counts from the first.
    pub fn click(&self, cold: bool) {
        self.inner().pending.get_or_insert((Instant::now(), cold));
    }

    /// It is there, with its page or without.
    pub fn shown(&self, late: bool) {
        let mut i = self.inner();
        let Some((from, cold)) = i.pending.take() else { return };
        let ms = from.elapsed().as_millis().min(u128::from(u32::MAX)) as u32;
        i.samples.push_back(Sample { cold, ms, late });
        while i.samples.len() > KEPT {
            i.samples.pop_front();
        }
        if let Ok(b) = serde_json::to_vec(&i.samples) {
            let _ = fs::write(&i.file, b);
        }
    }

    pub fn stats(&self) -> Value {
        let i = self.inner();
        let of = |cold: bool| {
            let mut ms: Vec<u32> = i.samples.iter().filter(|s| s.cold == cold).map(|s| s.ms).collect();
            ms.sort_unstable();
            json!({ "n": ms.len(), "p50": percentile(&ms, 50), "p95": percentile(&ms, 95), "late": i.samples.iter().filter(|s| s.cold == cold && s.late).count() })
        };
        json!({ "cold": of(true), "warm": of(false) })
    }
}

/// Nearest rank. None without a sample.
fn percentile(sorted: &[u32], p: usize) -> Option<u32> {
    let rank = (sorted.len() * p).div_ceil(100);
    sorted.get(rank.checked_sub(1)?).copied()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nearest_rank() {
        assert_eq!(percentile(&[], 95), None);
        assert_eq!(percentile(&[7], 50), Some(7));
        let v: Vec<u32> = (1..=20).collect();
        assert_eq!((percentile(&v, 50), percentile(&v, 95)), (Some(10), Some(19)));
    }

    #[test]
    fn an_opening_is_counted_once_from_the_first_click() {
        let file = std::env::temp_dir().join(format!("orbit-latency-{}.json", std::process::id()));
        let _ = fs::remove_file(&file);
        let l = Latency::load(file.clone());
        l.shown(false);
        l.click(true);
        l.click(false);
        l.shown(false);
        l.shown(false);
        let s = Latency::load(file.clone()).stats();
        assert_eq!((s["cold"]["n"].as_u64(), s["warm"]["n"].as_u64()), (Some(1), Some(0)));
        fs::remove_file(file).unwrap();
    }
}
