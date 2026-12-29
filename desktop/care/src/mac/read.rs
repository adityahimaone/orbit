//! The readings of a Mac. Every part may be missing: then the field stays empty, and nothing is
//! made up.
use super::{iokit, smc::Smc};
use crate::{
    sample::{Battery, Counters, Cpu, Disk, Mem, Net, Pressure, Process, Snapshot, rate, usage},
    smc::{Part, fans},
};
use std::{
    collections::HashMap,
    ffi::{CStr, c_void},
    mem::size_of,
    ptr::null_mut,
    time::{Instant, SystemTime, UNIX_EPOCH},
};

fn sysctl<T: Copy + Default>(name: &CStr) -> Option<T> {
    let mut v = T::default();
    let mut len = size_of::<T>();
    let ok = unsafe { libc::sysctlbyname(name.as_ptr(), (&raw mut v).cast(), &mut len, null_mut(), 0) };
    (ok == 0).then_some(v)
}

/// The port is asked for once: each call would add a reference.
fn host() -> u32 {
    static HOST: std::sync::OnceLock<u32> = std::sync::OnceLock::new();
    *HOST.get_or_init(|| unsafe { libc::mach_host_self() })
}

fn cores() -> Vec<(u64, u64)> {
    unsafe {
        let (mut n, mut info, mut len) = (0u32, null_mut::<i32>(), 0u32);
        if libc::host_processor_info(host(), libc::PROCESSOR_CPU_LOAD_INFO, &mut n, &mut info, &mut len) != 0 || info.is_null() {
            return vec![];
        }
        let ticks = std::slice::from_raw_parts(info, len as usize);
        let out = ticks
            .as_chunks::<{ libc::CPU_STATE_MAX as usize }>()
            .0
            .iter()
            .map(|t| {
                let v = |i: i32| u64::from(t[i as usize] as u32);
                let busy = v(libc::CPU_STATE_USER) + v(libc::CPU_STATE_SYSTEM) + v(libc::CPU_STATE_NICE);
                (busy, busy + v(libc::CPU_STATE_IDLE))
            })
            .collect();
        libc::vm_deallocate(libc::mach_task_self(), info as usize, len as usize * size_of::<i32>());
        out
    }
}

fn memory() -> Option<Mem> {
    let total: u64 = sysctl(c"hw.memsize")?;
    let page: u64 = sysctl::<u64>(c"hw.pagesize").filter(|&p| p > 0)?;
    let vm: libc::vm_statistics64 = unsafe {
        let mut vm: libc::vm_statistics64 = std::mem::zeroed();
        let mut count = (size_of::<libc::vm_statistics64>() / size_of::<i32>()) as u32;
        if libc::host_statistics64(host(), libc::HOST_VM_INFO64, (&raw mut vm).cast(), &mut count) != 0 {
            return None;
        }
        vm
    };
    let (wired, compressed) = (u64::from(vm.wire_count) * page, u64::from(vm.compressor_page_count) * page);
    let app = u64::from(vm.internal_page_count).saturating_sub(u64::from(vm.purgeable_count)) * page;
    let swap = unsafe {
        let mut s: libc::xsw_usage = std::mem::zeroed();
        let mut len = size_of::<libc::xsw_usage>();
        (libc::sysctlbyname(c"vm.swapusage".as_ptr(), (&raw mut s).cast(), &mut len, null_mut(), 0) == 0).then_some(s.xsu_used)
    };
    let pressure = match sysctl::<i32>(c"kern.memorystatus_vm_pressure_level") {
        Some(4) => Pressure::Critical,
        Some(2) => Pressure::Warning,
        _ => Pressure::Normal,
    };
    Some(Mem { total, used: (app + wired + compressed).min(total), wired, compressed, swap_used: swap.unwrap_or(0), pressure })
}

/// Bytes of the real network ports since the start of the computer, and the busiest one.
fn network() -> (u64, u64, String) {
    let mut mib = [libc::CTL_NET, libc::PF_ROUTE, 0, 0, libc::NET_RT_IFLIST2, 0];
    let mut len = 0;
    let (mut sent, mut received, mut best) = (0u64, 0u64, (0u64, String::new()));
    unsafe {
        if libc::sysctl(mib.as_mut_ptr(), 6, null_mut(), &mut len, null_mut(), 0) != 0 {
            return (0, 0, String::new());
        }
        let mut buf = vec![0u8; len + 4096];
        len = buf.len();
        if libc::sysctl(mib.as_mut_ptr(), 6, buf.as_mut_ptr().cast(), &mut len, null_mut(), 0) != 0 {
            return (0, 0, String::new());
        }
        let mut at = 0;
        while at + 4 <= len {
            let size = usize::from(u16::from_ne_bytes([buf[at], buf[at + 1]]));
            if size == 0 || at + size > len {
                break;
            }
            if i32::from(buf[at + 3]) == libc::RTM_IFINFO2 && size >= size_of::<libc::if_msghdr2>() {
                let m: libc::if_msghdr2 = std::ptr::read_unaligned(buf.as_ptr().add(at).cast());
                let mut name = [0u8; libc::IF_NAMESIZE];
                if !libc::if_indextoname(u32::from(m.ifm_index), name.as_mut_ptr().cast()).is_null() {
                    let name = CStr::from_bytes_until_nul(&name).map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
                    // Wi-Fi and cables. Tunnels ride on these, so counting them too would count twice.
                    if name.starts_with("en") {
                        let (i, o) = (m.ifm_data.ifi_ibytes, m.ifm_data.ifi_obytes);
                        received += i;
                        sent += o;
                        if i + o > best.0 {
                            best = (i + o, name);
                        }
                    }
                }
            }
            at += size;
        }
    }
    (sent, received, best.1)
}

fn disk_space() -> Option<(u64, u64)> {
    unsafe {
        let mut s: libc::statfs = std::mem::zeroed();
        // The data volume holds the files; "/" is the sealed system volume.
        let ok = libc::statfs(c"/System/Volumes/Data".as_ptr(), &mut s) == 0 || libc::statfs(c"/".as_ptr(), &mut s) == 0;
        ok.then(|| (s.f_blocks * u64::from(s.f_bsize), s.f_bavail * u64::from(s.f_bsize)))
    }
}

fn disk_counters() -> (u64, u64) {
    let (mut read, mut write) = (0, 0);
    iokit::each(c"IOBlockStorageDriver", &mut |p| {
        read += p.inner(c"Statistics", c"Bytes (Read)").unwrap_or(0).max(0) as u64;
        write += p.inner(c"Statistics", c"Bytes (Write)").unwrap_or(0).max(0) as u64;
    });
    (read, write)
}

fn battery() -> Option<Battery> {
    let mut out = None;
    iokit::each(c"AppleSmartBattery", &mut |p| {
        let max = p.number(c"MaxCapacity").unwrap_or(0);
        let Some(current) = p.number(c"CurrentCapacity").filter(|_| max > 0) else { return };
        let raw = p.number(c"AppleRawMaxCapacity").or_else(|| p.number(c"NominalChargeCapacity"));
        let design = p.number(c"DesignCapacity").filter(|&d| d > 0);
        let volts = p.number(c"Voltage").unwrap_or(0) as f32 / 1000.0;
        // Negative numbers arrive as very large ones.
        let amps = p.number(c"InstantAmperage").or_else(|| p.number(c"Amperage")).map(|a| a as i32 as f32 / 1000.0);
        let charging = p.number(c"IsCharging") == Some(1);
        let minutes = p.number(c"TimeRemaining").filter(|&m| m > 0 && m < 6000);
        out = Some(Battery {
            percent: (current * 100 / max).clamp(0, 100) as u8,
            charging,
            plugged: p.number(c"ExternalConnected") == Some(1),
            cycles: p.number(c"CycleCount").map(|c| c.max(0) as u32),
            health: raw.zip(design).map(|(r, d)| (r * 100 / d).clamp(0, 100) as u8),
            temp: p.number(c"Temperature").map(|t| t as f32 / 100.0).filter(|t| (0.0..90.0).contains(t)),
            watts: amps.map(|a| a * volts).filter(|w| w.abs() < 300.0),
            minutes_left: minutes.map(|m| m as u32),
        });
    });
    out
}

fn gpu() -> Option<f32> {
    let mut out: Option<f32> = None;
    iokit::each(c"IOAccelerator", &mut |p| {
        if let Some(v) = p.inner(c"PerformanceStatistics", c"Device Utilization %") {
            out = Some(out.unwrap_or(0.0).max(v.clamp(0, 100) as f32));
        }
    });
    out
}

/// A number that changes at local midnight.
fn day(at: i64) -> i64 {
    unsafe {
        let mut tm: libc::tm = std::mem::zeroed();
        let t = at as libc::time_t;
        libc::localtime_r(&t, &mut tm);
        i64::from(tm.tm_year) * 1000 + i64::from(tm.tm_yday)
    }
}

/// Keeps what is needed between two looks.
pub struct Reader {
    smc: Option<Smc>,
    sensors: Vec<(String, Part)>,
    before: Option<Counters>,
    start: Instant,
    day: i64,
    sent: u64,
    received: u64,
}

impl Default for Reader {
    fn default() -> Self {
        let smc = Smc::open();
        let sensors = smc.as_ref().map(Smc::sensors).unwrap_or_default();
        Reader { smc, sensors, before: None, start: Instant::now(), day: 0, sent: 0, received: 0 }
    }
}

impl Reader {
    pub fn sensor_names(&self) -> Vec<String> {
        self.sensors.iter().map(|s| s.0.clone()).collect()
    }

    pub fn read(&mut self) -> Snapshot {
        let at = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs() as i64);
        let day = day(at);
        let (sent, received, interface) = network();
        let (read, write) = disk_counters();
        let now = Counters { at: self.start.elapsed().as_secs_f64(), cores: cores(), sent, received, read, write };
        let before = self.before.take();
        let seconds = before.as_ref().map_or(0.0, |b| now.at - b.at);
        let empty = Counters::default();
        let b = before.as_ref().unwrap_or(&empty);
        let (total, each) = usage(&b.cores, &now.cores);
        if day != self.day {
            (self.day, self.sent, self.received) = (day, 0, 0);
        }
        if before.is_some() {
            self.sent += now.sent.saturating_sub(b.sent);
            self.received += now.received.saturating_sub(b.received);
        }
        let mut load = [0f64; 1];
        let loaded = unsafe { libc::getloadavg(load.as_mut_ptr(), 1) } == 1;
        let efficiency = sysctl::<i32>(c"hw.perflevel1.logicalcpu").unwrap_or(0).max(0) as usize;
        let boot = sysctl::<Boot>(c"kern.boottime").map_or(0, |b| b.0.tv_sec);
        let smc = self.smc.as_ref();
        let out = Snapshot {
            at,
            // The first look has nothing to compare with, so it says nothing about use.
            cpu: (before.is_some() && !now.cores.is_empty()).then(|| Cpu { total, cores: each, efficiency, load: if loaded { load[0] as f32 } else { 0.0 } }),
            mem: memory(),
            net: before.as_ref().map(|b| Net { up: rate(b.sent, now.sent, seconds), down: rate(b.received, now.received, seconds), interface, sent: self.sent, received: self.received }),
            disk: disk_space().map(|(total, free)| Disk { total, free, read: rate(b.read, now.read, seconds), write: rate(b.write, now.write, seconds) }),
            battery: battery(),
            cpu_temp: smc.and_then(|s| s.hottest(&self.sensors, Part::Cpu)),
            gpu_temp: smc.and_then(|s| s.hottest(&self.sensors, Part::Gpu)),
            gpu: gpu(),
            fans: smc.map(|s| fans(s)).unwrap_or_default(),
            uptime: if boot > 0 { (at - boot).max(0) as u64 } else { 0 },
        };
        self.before = Some(now);
        out
    }
}

#[derive(Clone, Copy)]
struct Boot(libc::timeval);
impl Default for Boot {
    fn default() -> Self {
        Boot(libc::timeval { tv_sec: 0, tv_usec: 0 })
    }
}

/// The processes of this user. CPU use is what each did since the call before.
#[derive(Default)]
pub struct Processes {
    before: HashMap<i32, u64>,
    at: Option<Instant>,
}

/// "/Applications/Google Chrome.app/…/Helper" belongs to "Google Chrome".
pub fn app_of(path: &str) -> Option<String> {
    let end = path.find(".app/")?;
    path[..end].rsplit('/').next().filter(|n| !n.is_empty()).map(Into::into)
}

impl Processes {
    pub fn read(&mut self) -> Vec<Process> {
        let mut pids = vec![0i32; 4096];
        let n = unsafe { libc::proc_listallpids(pids.as_mut_ptr().cast::<c_void>(), (pids.len() * size_of::<i32>()) as i32) };
        pids.truncate(n.max(0) as usize);
        let mut base = libc::mach_timebase_info { numer: 1, denom: 1 };
        unsafe { libc::mach_timebase_info(&mut base) };
        let passed = self.at.map_or(0.0, |a| a.elapsed().as_nanos() as f64);
        let mut now = HashMap::new();
        let mut out = vec![];
        for pid in pids.into_iter().filter(|&p| p > 0) {
            unsafe {
                let mut use_: libc::rusage_info_v2 = std::mem::zeroed();
                if libc::proc_pid_rusage(pid, libc::RUSAGE_INFO_V2, (&raw mut use_).cast()) != 0 {
                    continue;
                }
                let mut buf = [0u8; 4096];
                let len = libc::proc_pidpath(pid, buf.as_mut_ptr().cast(), buf.len() as u32);
                let path = String::from_utf8_lossy(&buf[..len.max(0) as usize]).into_owned();
                let name = path.rsplit('/').next().unwrap_or_default().to_string();
                // The times are in ticks of the clock, not in nanoseconds.
                let spent = (use_.ri_user_time + use_.ri_system_time).saturating_mul(u64::from(base.numer)) / u64::from(base.denom.max(1));
                let cpu = match self.before.get(&pid) {
                    Some(&b) if passed > 0.0 => (spent.saturating_sub(b) as f64 / passed * 100.0) as f32,
                    _ => 0.0,
                };
                now.insert(pid, spent);
                out.push(Process { pid, app: app_of(&path), name, memory: use_.ri_phys_footprint, cpu });
            }
        }
        self.before = now;
        self.at = Some(Instant::now());
        out
    }

    /// Names of the programs and apps that run now.
    pub fn names(&mut self) -> Vec<String> {
        let mut all: Vec<String> = self.read().into_iter().flat_map(|p| [Some(p.name), p.app]).flatten().filter(|n| !n.is_empty()).collect();
        all.sort();
        all.dedup();
        all
    }
}

/// These run on the Mac of CI: they say that the calls still give what they should.
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_mac_tells_about_itself() {
        let mut r = Reader::default();
        r.read();
        std::thread::sleep(std::time::Duration::from_millis(300));
        let s = r.read();
        let cpu = s.cpu.expect("cpu");
        assert!(!cpu.cores.is_empty() && (0.0..=100.0).contains(&cpu.total));
        let m = s.mem.expect("memory");
        assert!(m.total > 1_000_000_000 && m.used > 100_000_000 && m.used <= m.total && m.wired > 0);
        let d = s.disk.expect("disk");
        assert!(d.total > 1_000_000_000 && d.free <= d.total);
        assert!(s.net.is_some() && s.uptime > 0);
        // Sensors, fans and a battery are there or not; reading must not fail either way.
        println!("sensors {} fans {:?} cpu {:?} battery {:?} gpu {:?}", r.sensor_names().len(), s.fans, s.cpu_temp, s.battery, s.gpu);
    }

    #[test]
    fn processes_are_listed_with_their_memory() {
        let mut p = Processes::default();
        p.read();
        let own = std::process::id() as i32;
        let all = p.read();
        assert!(all.iter().any(|x| x.pid == own && x.memory > 0));
        assert_eq!(app_of("/Applications/Google Chrome.app/Contents/Frameworks/x/Helper.app/Contents/MacOS/Helper"), Some("Google Chrome".into()));
        assert_eq!(app_of("/usr/sbin/cupsd"), None);
    }
}
