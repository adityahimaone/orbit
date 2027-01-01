//! The readings of a Windows PC. Every part may be missing: then the field stays empty, and
//! nothing is made up.
use crate::sample::{Battery, Counters, Cpu, Disk, Mem, Net, Pressure, Process, Snapshot, rate, usage};
use std::{
    collections::{HashMap, HashSet},
    ffi::c_void,
    mem::size_of,
    path::Path,
    time::{Instant, SystemTime, UNIX_EPOCH},
};
use windows::{
    Win32::{
        Foundation::{CloseHandle, FILETIME, HANDLE, HWND, LPARAM, WPARAM},
        NetworkManagement::{
            IpHelper::{FreeMibTable, GetIfTable2, MIB_IF_TABLE2},
            Ndis::IfOperStatusUp,
        },
        Storage::FileSystem::{CreateFileW, FILE_FLAGS_AND_ATTRIBUTES, FILE_SHARE_READ, FILE_SHARE_WRITE, GetDiskFreeSpaceExW, OPEN_EXISTING},
        System::{
            IO::DeviceIoControl,
            Ioctl::{DISK_PERFORMANCE, IOCTL_DISK_PERFORMANCE},
            Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS},
            ProcessStatus::{EnumProcesses, GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS},
            SystemInformation::{GetTickCount64, GlobalMemoryStatusEx, MEMORYSTATUSEX},
            Threading::{GetProcessTimes, OpenProcess, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION, QueryFullProcessImageNameW},
        },
        UI::WindowsAndMessaging::{EnumWindows, GetWindowTextLengthW, GetForegroundWindow, GetWindowThreadProcessId, IsWindowVisible, PostMessageW, WM_CLOSE},
    },
    core::{BOOL, PCWSTR, PWSTR},
};

/// SystemProcessorPerformanceInformation. Times are in units of 100 nanoseconds.
#[repr(C)]
#[derive(Clone, Copy, Default)]
struct Core {
    idle: i64,
    /// With the idle time in it.
    kernel: i64,
    user: i64,
    dpc: i64,
    interrupt: i64,
    count: u32,
}

#[link(name = "ntdll")]
unsafe extern "system" {
    fn NtQuerySystemInformation(class: i32, out: *mut c_void, len: u32, used: *mut u32) -> i32;
}

/// Busy and all time of each core.
fn cores() -> Vec<(u64, u64)> {
    let mut all = [Core::default(); 256];
    let mut used = 0;
    if unsafe { NtQuerySystemInformation(8, all.as_mut_ptr().cast(), size_of::<[Core; 256]>() as u32, &mut used) } < 0 {
        return vec![];
    }
    all.iter()
        .take(used as usize / size_of::<Core>())
        .map(|c| {
            let whole = (c.kernel + c.user).max(0) as u64;
            (whole.saturating_sub(c.idle.max(0) as u64), whole)
        })
        .collect()
}

fn memory() -> Option<Mem> {
    let mut m = MEMORYSTATUSEX { dwLength: size_of::<MEMORYSTATUSEX>() as u32, ..Default::default() };
    unsafe { GlobalMemoryStatusEx(&mut m) }.ok()?;
    let pressure = match m.dwMemoryLoad {
        95.. => Pressure::Critical,
        85.. => Pressure::Warning,
        _ => Pressure::Normal,
    };
    Some(Mem { total: m.ullTotalPhys, used: m.ullTotalPhys.saturating_sub(m.ullAvailPhys), wired: 0, compressed: 0, swap_used: 0, pressure })
}

/// Bytes of the real network ports since the start of the computer, and the busiest one.
fn network() -> (u64, u64, String) {
    let (mut sent, mut received, mut best) = (0u64, 0u64, (0u64, String::new()));
    unsafe {
        let mut table: *mut MIB_IF_TABLE2 = std::ptr::null_mut();
        if GetIfTable2(&mut table).0 != 0 || table.is_null() {
            return (0, 0, String::new());
        }
        let rows = std::slice::from_raw_parts((&raw const (*table).Table).cast::<windows::Win32::NetworkManagement::IpHelper::MIB_IF_ROW2>(), (*table).NumEntries as usize);
        for r in rows {
            // Wi-Fi and cables. Tunnels and virtual switches ride on these, so counting them
            // too would count twice. The first bit says that it is hardware.
            if r.OperStatus == IfOperStatusUp && r.InterfaceAndOperStatusFlags._bitfield & 1 != 0 && matches!(r.Type, 6 | 71) {
                sent += r.OutOctets;
                received += r.InOctets;
                if r.InOctets + r.OutOctets > best.0 {
                    let end = r.Alias.iter().position(|&c| c == 0).unwrap_or(r.Alias.len());
                    best = (r.InOctets + r.OutOctets, String::from_utf16_lossy(&r.Alias[..end]));
                }
            }
        }
        FreeMibTable(table.cast());
    }
    (sent, received, best.1)
}

fn disk_space() -> Option<(u64, u64)> {
    let root = super::wide(format!("{}\\", std::env::var("SystemDrive").unwrap_or_else(|_| "C:".into())));
    let (mut free, mut total) = (0u64, 0u64);
    unsafe { GetDiskFreeSpaceExW(PCWSTR(root.as_ptr()), Some(&mut free), Some(&mut total), None) }.ok()?;
    Some((total, free))
}

/// Bytes read and written by the first disks. Asking needs no right to read them.
fn disk_counters() -> (u64, u64) {
    let (mut read, mut write) = (0, 0);
    for n in 0..4 {
        let name = super::wide(format!(r"\\.\PhysicalDrive{n}"));
        let Ok(drive) = (unsafe { CreateFileW(PCWSTR(name.as_ptr()), 0, FILE_SHARE_READ | FILE_SHARE_WRITE, None, OPEN_EXISTING, FILE_FLAGS_AND_ATTRIBUTES(0), None) }) else { continue };
        let mut p = DISK_PERFORMANCE::default();
        let mut used = 0;
        if unsafe { DeviceIoControl(drive, IOCTL_DISK_PERFORMANCE, None, 0, Some((&raw mut p).cast()), size_of::<DISK_PERFORMANCE>() as u32, Some(&mut used), None) }.is_ok() {
            read += p.BytesRead.max(0) as u64;
            write += p.BytesWritten.max(0) as u64;
        }
        let _ = unsafe { CloseHandle(drive) };
    }
    (read, write)
}

fn battery() -> Option<Battery> {
    let mut s = SYSTEM_POWER_STATUS::default();
    unsafe { GetSystemPowerStatus(&mut s) }.ok()?;
    // 128: there is none. 8: it is charging.
    (s.BatteryFlag & 128 == 0 && s.BatteryLifePercent <= 100).then(|| Battery {
        percent: s.BatteryLifePercent,
        charging: s.BatteryFlag & 8 != 0,
        plugged: s.ACLineStatus == 1,
        minutes_left: (s.BatteryLifeTime != u32::MAX).then_some(s.BatteryLifeTime / 60),
        ..Default::default()
    })
}

/// Keeps what is needed between two looks.
pub struct Reader {
    before: Option<Counters>,
    start: Instant,
    day: i64,
    sent: u64,
    received: u64,
}

impl Default for Reader {
    fn default() -> Self {
        Reader { before: None, start: Instant::now(), day: 0, sent: 0, received: 0 }
    }
}

impl Reader {
    /// No sensor can be read.
    pub fn sensor_names(&self) -> Vec<String> {
        vec![]
    }

    pub fn read(&mut self) -> Snapshot {
        let at = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs() as i64);
        let today = unsafe { windows::Win32::System::SystemInformation::GetLocalTime() };
        let day = i64::from(today.wYear) * 10_000 + i64::from(today.wMonth) * 100 + i64::from(today.wDay);
        let (sent, received, interface) = network();
        let (read, write) = disk_counters();
        let now = Counters { at: self.start.elapsed().as_secs_f64(), cores: cores(), sent, received, read, write };
        let before = self.before.take();
        let seconds = before.as_ref().map_or(0.0, |b| now.at - b.at);
        let (total, each) = usage(before.as_ref().map_or(&[][..], |b| &b.cores), &now.cores);
        if day != self.day {
            (self.day, self.sent, self.received) = (day, 0, 0);
        }
        if let Some(b) = &before {
            self.sent += now.sent.saturating_sub(b.sent);
            self.received += now.received.saturating_sub(b.received);
        }
        let out = Snapshot {
            at,
            // The first look has nothing to compare with, so it says nothing about use.
            cpu: (before.is_some() && !now.cores.is_empty()).then_some(Cpu { total, cores: each, efficiency: 0, load: 0.0 }),
            mem: memory(),
            net: before.as_ref().map(|b| Net { up: rate(b.sent, now.sent, seconds), down: rate(b.received, now.received, seconds), interface, sent: self.sent, received: self.received }),
            disk: disk_space().map(|(total, free)| Disk { total, free, read: before.as_ref().map_or(0, |b| rate(b.read, now.read, seconds)), write: before.as_ref().map_or(0, |b| rate(b.write, now.write, seconds)) }),
            battery: battery(),
            uptime: unsafe { GetTickCount64() } / 1000,
            ..Default::default()
        };
        self.before = Some(now);
        out
    }
}

fn ticks(t: FILETIME) -> u64 {
    u64::from(t.dwHighDateTime) << 32 | u64::from(t.dwLowDateTime)
}

/// The process, its program's file, its memory and the processor time it has used.
fn look(pid: u32) -> Option<(String, u64, u64)> {
    unsafe {
        let p: HANDLE = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let mut name = [0u16; 1024];
        let mut len = name.len() as u32;
        let named = QueryFullProcessImageNameW(p, PROCESS_NAME_WIN32, PWSTR(name.as_mut_ptr()), &mut len);
        let mut mem = PROCESS_MEMORY_COUNTERS::default();
        let measured = GetProcessMemoryInfo(p, &mut mem, size_of::<PROCESS_MEMORY_COUNTERS>() as u32);
        let mut t = [FILETIME::default(); 4];
        let [made, ended, kernel, user] = &mut t;
        let timed = GetProcessTimes(p, made, ended, kernel, user);
        let _ = CloseHandle(p);
        named.ok()?;
        measured.ok()?;
        timed.ok()?;
        Some((String::from_utf16_lossy(&name[..len as usize]), mem.WorkingSetSize as u64, ticks(t[2]) + ticks(t[3])))
    }
}

unsafe extern "system" fn gather(window: HWND, into: LPARAM) -> BOOL {
    // SAFETY: the address of the list that `windows_of_apps` holds while this runs.
    let all = unsafe { &mut *(into.0 as *mut Vec<(HWND, u32)>) };
    if unsafe { IsWindowVisible(window) }.as_bool() && unsafe { GetWindowTextLengthW(window) } > 0 {
        let mut pid = 0;
        unsafe { GetWindowThreadProcessId(window, Some(&mut pid)) };
        all.push((window, pid));
    }
    true.into()
}

/// The windows that the owner sees, each with its process.
fn windows_of_apps() -> Vec<(HWND, u32)> {
    let mut all: Vec<(HWND, u32)> = vec![];
    let _ = unsafe { EnumWindows(Some(gather), LPARAM((&raw mut all) as isize)) };
    all
}

fn stem(path: &str) -> String {
    Path::new(path).file_stem().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default()
}

/// The processes of this user. CPU use is what each did since the call before.
#[derive(Default)]
pub struct Processes {
    before: HashMap<i32, u64>,
    at: Option<Instant>,
}

impl Processes {
    pub fn read(&mut self) -> Vec<Process> {
        let mut pids = vec![0u32; 4096];
        let mut used = 0;
        if unsafe { EnumProcesses(pids.as_mut_ptr(), (pids.len() * size_of::<u32>()) as u32, &mut used) }.is_err() {
            return vec![];
        }
        pids.truncate(used as usize / size_of::<u32>());
        let passed = self.at.map_or(0.0, |a| a.elapsed().as_nanos() as f64 / 100.0);
        let seen: Vec<(u32, String, u64, u64)> = pids.into_iter().filter(|&p| p > 0).filter_map(|pid| look(pid).map(|(path, memory, spent)| (pid, path, memory, spent))).collect();
        // A program is an app when one of its processes has a window. Windows' own are not, nor is Orbit.
        let shown: HashSet<u32> = windows_of_apps().into_iter().map(|w| w.1).collect();
        let system = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".into()).to_lowercase();
        let own = std::env::current_exe().map(|p| p.to_string_lossy().to_lowercase()).unwrap_or_default();
        let ours = |path: &str| path.to_lowercase() == own;
        let apps: HashSet<String> = seen.iter().filter(|p| shown.contains(&p.0) && !p.1.to_lowercase().starts_with(&system) && !ours(&p.1)).map(|p| stem(&p.1)).collect();
        let mut now = HashMap::new();
        let out = seen
            .into_iter()
            .map(|(pid, path, memory, spent)| {
                let pid = pid as i32;
                let cpu = match self.before.get(&pid) {
                    Some(&b) if passed > 0.0 => (spent.saturating_sub(b) as f64 / passed * 100.0) as f32,
                    _ => 0.0,
                };
                now.insert(pid, spent);
                let name = stem(&path);
                Process { pid, app: (apps.contains(&name) && !ours(&path)).then(|| name.clone()), name, memory, cpu }
            })
            .collect();
        self.before = now;
        self.at = Some(Instant::now());
        out
    }

    /// Names of the programs that run now.
    pub fn names(&mut self) -> Vec<String> {
        let mut all: Vec<String> = self.read().into_iter().map(|p| p.name).filter(|n| !n.is_empty()).collect();
        all.sort();
        all.dedup();
        all
    }
}

/// Asks the windows of an app to close, as their own button would. Unsaved work makes it ask.
pub fn close(name: &str) -> bool {
    let mut asked = false;
    for (window, pid) in windows_of_apps() {
        if look(pid).is_some_and(|p| stem(&p.0) == name) {
            asked |= unsafe { PostMessageW(Some(window), WM_CLOSE, WPARAM(0), LPARAM(0)) }.is_ok();
        }
    }
    asked
}

/// The app in front, by the name its processes have.
pub fn front() -> Option<String> {
    let mut pid = 0;
    // SAFETY: both only read what Windows knows about the window in front.
    unsafe { GetWindowThreadProcessId(GetForegroundWindow(), Some(&mut pid)) };
    look(pid).map(|p| stem(&p.0))
}

/// Where the program of an open app is, to start it again.
pub fn path_of(name: &str) -> Option<String> {
    windows_of_apps().into_iter().find_map(|(_, pid)| look(pid).filter(|p| stem(&p.0) == name).map(|p| p.0))
}

/// These run on the Windows of CI: they say that the calls still give what they should.
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_pc_tells_about_itself() {
        let mut r = Reader::default();
        r.read();
        std::thread::sleep(std::time::Duration::from_millis(300));
        let s = r.read();
        let cpu = s.cpu.expect("cpu");
        assert!(!cpu.cores.is_empty() && (0.0..=100.0).contains(&cpu.total));
        let m = s.mem.expect("memory");
        assert!(m.total > 1_000_000_000 && m.used > 100_000_000 && m.used <= m.total);
        let d = s.disk.expect("disk");
        assert!(d.total > 1_000_000_000 && d.free <= d.total);
        assert!(s.net.is_some() && s.uptime > 0);
        println!("net {:?} disk {:?} battery {:?}", s.net, d, s.battery);
    }

    #[test]
    fn processes_are_listed_with_their_memory() {
        let mut p = Processes::default();
        p.read();
        let own = std::process::id() as i32;
        let all = p.read();
        assert!(all.iter().any(|x| x.pid == own && x.memory > 0 && x.app.is_none()));
        assert!(!close("no-such-program"));
    }
}
