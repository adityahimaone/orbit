//! One look at the computer, and what follows from a few of them. The numbers come from
//! `mac::read`; this part is the arithmetic, the same everywhere.
use serde::{Deserialize, Serialize};
use std::collections::VecDeque;

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
pub struct Cpu {
    /// 0 to 100 of all cores together.
    pub total: f32,
    pub cores: Vec<f32>,
    /// The first this many cores are the efficiency ones.
    pub efficiency: usize,
    pub load: f32,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
pub struct Mem {
    pub total: u64,
    /// What Activity Monitor counts: app memory, wired and compressed.
    pub used: u64,
    pub wired: u64,
    pub compressed: u64,
    pub swap_used: u64,
    pub pressure: Pressure,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, Default, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "lowercase")]
pub enum Pressure {
    #[default]
    Normal,
    Warning,
    Critical,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
pub struct Net {
    /// Bytes each second.
    pub up: u64,
    pub down: u64,
    pub interface: String,
    /// Since the app started today.
    pub sent: u64,
    pub received: u64,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
pub struct Disk {
    pub total: u64,
    pub free: u64,
    pub read: u64,
    pub write: u64,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
pub struct Battery {
    pub percent: u8,
    pub charging: bool,
    pub plugged: bool,
    pub cycles: Option<u32>,
    /// Capacity now, as a share of what it was built for.
    pub health: Option<u8>,
    pub temp: Option<f32>,
    /// Positive: into the battery.
    pub watts: Option<f32>,
    pub minutes_left: Option<u32>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
pub struct Fan {
    pub rpm: u32,
    pub min: u32,
    pub max: u32,
    pub target: u32,
    /// Set by us or another tool, not by macOS.
    pub forced: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
pub struct Snapshot {
    pub at: i64,
    pub cpu: Option<Cpu>,
    pub mem: Option<Mem>,
    pub net: Option<Net>,
    pub disk: Option<Disk>,
    pub battery: Option<Battery>,
    /// The hottest sensor of the processor and of the graphics, in °C.
    pub cpu_temp: Option<f32>,
    pub gpu_temp: Option<f32>,
    pub gpu: Option<f32>,
    pub fans: Vec<Fan>,
    pub uptime: u64,
}

/// Counters that only mean something next to the ones before.
#[derive(Clone, Debug, Default)]
pub struct Counters {
    /// Seconds, from a clock that does not jump.
    pub at: f64,
    /// Busy and all ticks of each core.
    pub cores: Vec<(u64, u64)>,
    pub sent: u64,
    pub received: u64,
    pub read: u64,
    pub write: u64,
}

pub fn usage(before: &[(u64, u64)], now: &[(u64, u64)]) -> (f32, Vec<f32>) {
    if before.len() != now.len() || now.is_empty() {
        return (0.0, vec![0.0; now.len()]);
    }
    let (mut busy, mut all) = (0u64, 0u64);
    let cores = before
        .iter()
        .zip(now)
        .map(|(a, b)| {
            let (x, y) = (b.0.saturating_sub(a.0), b.1.saturating_sub(a.1));
            busy += x;
            all += y;
            share(x, y)
        })
        .collect();
    (share(busy, all), cores)
}

fn share(part: u64, whole: u64) -> f32 {
    if whole == 0 { 0.0 } else { (part.min(whole) as f64 / whole as f64 * 100.0) as f32 }
}

/// Bytes each second. A counter that went back (an interface that left) counts as nothing.
pub fn rate(before: u64, now: u64, seconds: f64) -> u64 {
    if seconds <= 0.0 { 0 } else { (now.saturating_sub(before) as f64 / seconds) as u64 }
}

/// One entry of the history.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
pub struct Point {
    pub at: i64,
    pub cpu: f32,
    /// Share of memory in use.
    pub mem: f32,
    pub temp: Option<f32>,
    pub down: u64,
    pub up: u64,
}

/// A day of one point a minute, and the last two minutes as they came.
#[derive(Serialize, Deserialize, Default, Debug)]
#[serde(default)]
pub struct History {
    pub minutes: VecDeque<Point>,
    #[serde(skip)]
    pub recent: VecDeque<Point>,
}

const DAY: usize = 24 * 60;
const RECENT: usize = 60;

impl History {
    pub fn add(&mut self, s: &Snapshot) {
        let p = Point {
            at: s.at,
            cpu: s.cpu.as_ref().map_or(0.0, |c| c.total),
            mem: s.mem.as_ref().map_or(0.0, |m| share(m.used, m.total)),
            temp: s.cpu_temp,
            down: s.net.as_ref().map_or(0, |n| n.down),
            up: s.net.as_ref().map_or(0, |n| n.up),
        };
        if self.recent.len() >= RECENT {
            self.recent.pop_front();
        }
        self.recent.push_back(p);
        if self.minutes.back().is_none_or(|l| p.at - l.at >= 60 || p.at < l.at) {
            self.minutes.push_back(p);
        }
        while self.minutes.len() > DAY || self.minutes.front().is_some_and(|f| p.at - f.at > 86_400) {
            self.minutes.pop_front();
        }
    }
}

/// What the status bar can show.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Hash)]
#[serde(rename_all = "lowercase")]
pub enum Item {
    Cpu,
    Ram,
    Net,
    Temp,
    Fan,
    Disk,
    Power,
}

/// "4.2M" style, never wider than four letters before the unit.
pub fn bytes(n: u64) -> String {
    const UNITS: [&str; 5] = ["B", "K", "M", "G", "T"];
    let (mut v, mut u) = (n as f64, 0);
    while v >= 999.5 && u < UNITS.len() - 1 {
        v /= 1000.0;
        u += 1;
    }
    if u > 0 && v < 9.95 { format!("{v:.1}{}", UNITS[u]) } else { format!("{v:.0}{}", UNITS[u]) }
}

/// One item as short text. None when the computer does not tell.
pub fn label(item: Item, s: &Snapshot) -> Option<String> {
    Some(match item {
        Item::Cpu => format!("CPU {:.0}%", s.cpu.as_ref()?.total),
        Item::Ram => {
            let m = s.mem.as_ref()?;
            format!("RAM {:.0}%", share(m.used, m.total))
        }
        Item::Net => {
            let n = s.net.as_ref()?;
            format!("↑{} ↓{}", bytes(n.up), bytes(n.down))
        }
        Item::Temp => format!("{:.0}°", s.cpu_temp?),
        Item::Fan => format!("{}rpm", s.fans.first()?.rpm),
        Item::Disk => format!("{} free", bytes(s.disk.as_ref()?.free)),
        Item::Power => format!("{:.1}W", s.battery.as_ref()?.watts?.abs()),
    })
}

pub const LOW_DISK: u64 = 10_000_000_000;
const HOT: f32 = 80.0;
const BUSY_NET: u64 = 1_000_000;

/// The one thing that matters now, or the first that the owner chose.
pub fn pick(chosen: &[Item], s: &Snapshot) -> Item {
    if s.mem.as_ref().is_some_and(|m| m.pressure > Pressure::Normal) {
        Item::Ram
    } else if s.cpu_temp.is_some_and(|t| t >= HOT) {
        Item::Temp
    } else if s.net.as_ref().is_some_and(|n| n.up.max(n.down) >= BUSY_NET) {
        Item::Net
    } else if s.disk.as_ref().is_some_and(|d| d.free < LOW_DISK) {
        Item::Disk
    } else {
        chosen.first().copied().unwrap_or(Item::Cpu)
    }
}

/// Two lines of columns for the narrow look: names above, values below. The network takes a
/// column of its own with up above down.
pub fn columns(items: &[Item], s: &Snapshot) -> (String, String) {
    let (mut top, mut bottom) = (vec![], vec![]);
    for &i in items {
        let Some(text) = label(i, s) else { continue };
        let (a, b) = match (i, text.split_once(' ')) {
            (Item::Net, Some((up, down))) => (up.to_string(), down.to_string()),
            (Item::Cpu | Item::Ram, Some((name, value))) => (name.to_string(), value.to_string()),
            (Item::Temp, _) => ("TEMP".into(), text),
            (Item::Fan, _) => ("FAN".into(), text.trim_end_matches("rpm").to_string()),
            (Item::Disk, Some((value, _))) => ("SSD".into(), value.to_string()),
            _ => ("PWR".into(), text),
        };
        let wide = a.chars().count().max(b.chars().count()).max(4);
        top.push(format!("{a:>wide$}"));
        bottom.push(format!("{b:>wide$}"));
    }
    (top.join(" "), bottom.join(" "))
}

/// Two values above each other, each with its first letter. The width is that of the longest text
/// that these two can have, so that the status bar does not move. None: fewer than two are known.
pub fn stack(items: &[Item], s: &Snapshot) -> Option<(String, String)> {
    let mut all = items.iter().filter_map(|&i| {
        let text = label(i, s)?;
        let (letter, widest) = match i {
            Item::Cpu => ('C', 4),
            Item::Ram => ('R', 4),
            Item::Temp => ('T', 4),
            Item::Fan => ('F', 4),
            Item::Disk => ('D', 4),
            Item::Net => ('N', 5),
            Item::Power => ('P', 5),
        };
        let value = match i {
            // Two directions do not fit: the busier one.
            Item::Net => s.net.as_ref().map(|n| if n.up > n.down { format!("↑{}", bytes(n.up)) } else { format!("↓{}", bytes(n.down)) })?,
            Item::Cpu | Item::Ram => text.split_once(' ')?.1.into(),
            Item::Fan => text.trim_end_matches("rpm").into(),
            Item::Disk => text.trim_end_matches(" free").into(),
            _ => text,
        };
        Some((letter, value, widest))
    });
    let (a, b) = (all.next()?, all.next()?);
    let wide = a.2.max(b.2);
    let line = |(letter, value, _): (char, String, usize)| format!("{letter} {value:>wide$}");
    Some((line(a), line(b)))
}

/// The last values as small blocks.
pub fn spark(values: impl Iterator<Item = f32>) -> String {
    const BLOCKS: [char; 8] = ['▁', '▂', '▃', '▄', '▅', '▆', '▇', '█'];
    values.map(|v| BLOCKS[((v / 100.0 * 7.0).round() as usize).min(7)]).collect()
}

/// A process, for the lists of what uses most.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Process {
    pub pid: i32,
    pub name: String,
    /// The app it belongs to, when it is one.
    pub app: Option<String>,
    pub memory: u64,
    /// 100 is one core.
    pub cpu: f32,
}

/// Adds up the helpers of one app, which is what the owner knows.
pub fn by_app(all: Vec<Process>) -> Vec<Process> {
    let mut out: Vec<Process> = vec![];
    for p in all {
        match out.iter_mut().find(|o| o.app.is_some() && o.app == p.app) {
            Some(o) => {
                o.memory += p.memory;
                o.cpu += p.cpu;
                o.pid = o.pid.min(p.pid);
            }
            None => out.push(p),
        }
    }
    for o in &mut out {
        if let Some(a) = &o.app {
            o.name = a.clone();
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn use_of_the_cores_is_the_change_between_two_looks() {
        let (all, each) = usage(&[(10, 100), (0, 100)], &[(60, 200), (0, 200)]);
        assert_eq!((all, each), (25.0, vec![50.0, 0.0]));
        assert_eq!(usage(&[], &[(1, 2)]), (0.0, vec![0.0]));
        assert_eq!(rate(100, 50, 2.0), 0);
        assert_eq!(rate(0, 3000, 2.0), 1500);
    }

    #[test]
    fn sizes_stay_short() {
        assert_eq!([0, 999, 1000, 11_000, 4_250_000, 27_000_000_000].map(bytes), ["0B", "999B", "1.0K", "11K", "4.2M", "27G"]);
    }

    #[test]
    fn two_lines_line_up() {
        let s = Snapshot { cpu: Some(Cpu { total: 34.0, ..Default::default() }), net: Some(Net { up: 11_000, down: 5_000, ..Default::default() }), ..Default::default() };
        assert_eq!(columns(&[Item::Cpu, Item::Net, Item::Fan], &s), (" CPU  ↑11K".to_string(), " 34% ↓5.0K".to_string()));
        assert_eq!(spark([0.0, 50.0, 100.0, 300.0].into_iter()), "▁▅██");
    }

    #[test]
    fn stacked_values_keep_their_width() {
        let at = |cpu, used, up| Snapshot { cpu: Some(Cpu { total: cpu, ..Default::default() }), mem: Some(Mem { total: 100, used, ..Default::default() }), net: Some(Net { up, down: 5_000, ..Default::default() }), ..Default::default() };
        assert_eq!(stack(&[Item::Ram, Item::Cpu, Item::Net], &at(67.0, 80, 0)), Some(("R  80%".into(), "C  67%".into())));
        assert_eq!(stack(&[Item::Ram, Item::Cpu], &at(4.0, 100, 0)), Some(("R 100%".into(), "C   4%".into())));
        assert_eq!(stack(&[Item::Cpu, Item::Net], &at(4.0, 1, 999_000)), Some(("C    4%".into(), "N ↑999K".into())));
        assert_eq!((stack(&[Item::Cpu], &at(4.0, 1, 0)), stack(&[Item::Cpu, Item::Fan], &at(4.0, 1, 0))), (None, None));
    }

    #[test]
    fn auto_shows_what_is_wrong_first() {
        let mut s = Snapshot { mem: Some(Mem::default()), disk: Some(Disk { free: 50_000_000_000, ..Default::default() }), ..Default::default() };
        assert_eq!(pick(&[Item::Net], &s), Item::Net);
        s.disk.as_mut().unwrap().free = 1;
        assert_eq!(pick(&[Item::Cpu], &s), Item::Disk);
        s.cpu_temp = Some(91.0);
        assert_eq!(pick(&[], &s), Item::Temp);
        s.mem.as_mut().unwrap().pressure = Pressure::Warning;
        assert_eq!(pick(&[], &s), Item::Ram);
        assert_eq!(label(Item::Temp, &s).unwrap(), "91°");
        assert_eq!(label(Item::Fan, &s), None);
    }

    #[test]
    fn history_keeps_a_day_of_minutes() {
        let mut h = History::default();
        for i in 0..3000 {
            h.add(&Snapshot { at: i * 30, ..Default::default() });
        }
        assert_eq!((h.minutes.len(), h.recent.len()), (DAY, 60));
        h.add(&Snapshot { at: 10_000_000, ..Default::default() });
        assert_eq!(h.minutes.len(), 1);
    }

    #[test]
    fn helpers_count_to_their_app() {
        let p = |pid, app: Option<&str>, memory| Process { pid, name: format!("p{pid}"), app: app.map(Into::into), memory, cpu: 1.0 };
        let out = by_app(vec![p(5, Some("Chrome"), 10), p(2, None, 1), p(3, Some("Chrome"), 5)]);
        assert_eq!(out.iter().map(|x| (x.pid, x.name.as_str(), x.memory)).collect::<Vec<_>>(), [(3, "Chrome", 15), (2, "p2", 1)]);
    }
}
