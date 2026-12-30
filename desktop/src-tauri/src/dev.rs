//! The page Developer. Ports and containers are read from the system's own tools, and only a
//! process that was shown with a port can be stopped. Costs come from Orbit and hold no names.
use crate::core::Core;
use serde::Serialize;
use serde_json::{Value, json};
use std::{
    collections::HashSet,
    process::Command,
    sync::{Arc, Mutex},
};
use tauri::State;

type Kept<'a> = State<'a, Arc<Core>>;

/// The processes that the last list showed.
#[derive(Default)]
pub struct Shown(Mutex<HashSet<u32>>);

#[derive(Serialize, PartialEq, Debug)]
pub struct Port {
    pub port: u16,
    pub pid: u32,
    pub name: String,
    /// Only this computer can reach it.
    pub local: bool,
}

/// Reads `lsof -F pcn`: a line per field, the process first and then its sockets.
#[cfg_attr(windows, allow(dead_code))] // lsof is not there
pub fn ports(out: &str) -> Vec<Port> {
    let (mut pid, mut name, mut all) = (0, String::new(), Vec::<Port>::new());
    for line in out.lines() {
        let Some((kind, rest)) = line.split_at_checked(1) else { continue };
        match kind {
            "p" => pid = rest.parse().unwrap_or(0),
            "c" => name = rest.into(),
            "n" => {
                let Some((host, port)) = rest.rsplit_once(':') else { continue };
                let (Ok(port), true) = (port.parse(), pid > 0) else { continue };
                let local = host == "127.0.0.1" || host == "[::1]";
                match all.iter_mut().find(|p| p.port == port && p.pid == pid) {
                    Some(p) => p.local &= local,
                    None => all.push(Port { port, pid, name: name.clone(), local }),
                }
            }
            _ => {}
        }
    }
    all.sort_by_key(|p| (p.port, p.pid));
    all
}

fn run(places: &[&str], args: &[&str]) -> Option<String> {
    let program = places.iter().find(|p| std::path::Path::new(p).exists())?;
    let out = Command::new(program).args(args).output().ok()?;
    // lsof ends with 1 when some of what it was asked for is not there.
    Some(String::from_utf8_lossy(&out.stdout).into_owned())
}

#[cfg(not(windows))]
const DOCKER: &[&str] = &["/usr/local/bin/docker", "/opt/homebrew/bin/docker"];
#[cfg(windows)]
const DOCKER: &[&str] = &[r"C:\Program Files\Docker\Docker\resources\bin\docker.exe"];

#[cfg(not(windows))]
fn listening() -> Vec<Port> {
    run(&["/usr/sbin/lsof"], &["-nP", "-iTCP", "-sTCP:LISTEN", "-F", "pcn"]).map(|o| ports(&o)).unwrap_or_default()
}

#[cfg(windows)]
fn listening() -> Vec<Port> {
    let names: std::collections::HashMap<u32, String> = orbit_care::win::read::Processes::default().read().into_iter().map(|p| (p.pid as u32, p.name)).collect();
    let netstat = |family| crate::os::command(r"C:\Windows\System32\netstat.exe").args(["-ano", "-p", family]).output().map(|o| String::from_utf8_lossy(&o.stdout).into_owned()).unwrap_or_default();
    netstat_ports(&format!("{}{}", netstat("TCP"), netstat("TCPv6")), &names)
}

/// Reads `netstat -ano`. The state is written in the language of Windows, so a socket that listens
/// is told by its far side being empty. Processes of others have no name here and are left out.
#[cfg_attr(not(windows), allow(dead_code))]
fn netstat_ports(out: &str, names: &std::collections::HashMap<u32, String>) -> Vec<Port> {
    let mut all = Vec::<Port>::new();
    for line in out.lines() {
        let f: Vec<&str> = line.split_whitespace().collect();
        let [proto, near, far, _state, pid] = f[..] else { continue };
        let (true, Some((host, port))) = (proto == "TCP" && matches!(far, "0.0.0.0:0" | "[::]:0"), near.rsplit_once(':')) else { continue };
        let (Ok(port), Ok(pid)) = (port.parse(), pid.parse::<u32>()) else { continue };
        let Some(name) = names.get(&pid) else { continue };
        let local = host == "127.0.0.1" || host == "[::1]";
        match all.iter_mut().find(|p| p.port == port && p.pid == pid) {
            Some(p) => p.local &= local,
            None => all.push(Port { port, pid, name: name.clone(), local }),
        }
    }
    all.sort_by_key(|p| (p.port, p.pid));
    all
}

fn on(core: &Core) -> Result<(), String> {
    if core.state().hidden {
        return Err("hidden".into());
    }
    if core.state().settings.on("dev") { Ok(()) } else { Err("module_off".into()) }
}

#[tauri::command(async)]
pub fn dev_about(core: Kept, shown: State<Shown>) -> Result<Value, String> {
    on(&core)?;
    if !cfg!(any(target_os = "macos", windows)) {
        return Ok(json!({ "ports": null, "containers": null }));
    }
    let open = listening();
    *shown.0.lock().map_err(|_| "failed")? = open.iter().map(|p| p.pid).collect();
    let containers = run(DOCKER, &["ps", "--format", "{{.Names}}\t{{.Image}}\t{{.Status}}"]).map(|o| {
        o.lines()
            .filter_map(|l| {
                let mut f = l.split('\t');
                Some(json!({ "name": f.next()?, "image": f.next()?, "status": f.next()? }))
            })
            .collect::<Vec<_>>()
    });
    Ok(json!({ "ports": open, "containers": containers }))
}

/// Asks a process to end, as Ctrl C would. The system refuses one of another user.
#[tauri::command(async)]
pub fn dev_stop(core: Kept, shown: State<Shown>, pid: u32) -> Result<(), String> {
    on(&core)?;
    if !shown.0.lock().map_err(|_| "failed")?.contains(&pid) || pid <= 1 || pid == std::process::id() {
        return Err("not_offered".into());
    }
    if end(pid) { Ok(()) } else { Err("not_stopped".into()) }
}

#[cfg(not(windows))]
fn end(pid: u32) -> bool {
    Command::new("/bin/kill").args(["-TERM", &pid.to_string()]).status().is_ok_and(|s| s.success())
}
/// Windows has no signal that asks a server without a window, so it is ended.
#[cfg(windows)]
fn end(pid: u32) -> bool {
    crate::os::command(r"C:\Windows\System32\taskkill.exe").args(["/F", "/PID", &pid.to_string()]).status().is_ok_and(|s| s.success())
}

#[tauri::command(async)]
pub fn dev_usage(core: Kept) -> Result<Value, String> {
    on(&core)?;
    core.orbit("usage", json!({}))
}

#[cfg(test)]
mod tests {
    use super::{Port, netstat_ports, ports};

    #[test]
    fn reads_what_listens_on_windows() {
        let out = "Active Connections\n\n  Proto  Local Address  Foreign Address  State  PID\n  TCP  127.0.0.1:5173  0.0.0.0:0  LISTENING  42\n  TCP  [::1]:5173  [::]:0  ABH\u{d6}REN  42\n  TCP  10.0.0.2:5000  1.2.3.4:443  ESTABLISHED  42\n  TCP  0.0.0.0:135  0.0.0.0:0  LISTENING  9\n";
        let names = [(42, "node".to_string())].into();
        assert_eq!(netstat_ports(out, &names), [Port { port: 5173, pid: 42, name: "node".into(), local: true }]);
    }

    #[test]
    fn reads_what_listens() {
        let out = "p42\ncnode\nf20\nn127.0.0.1:5173\nf21\nn[::1]:5173\np7\ncpostgres\nf3\nn*:5432\n";
        assert_eq!(ports(out), [Port { port: 5173, pid: 42, name: "node".into(), local: true }, Port { port: 5432, pid: 7, name: "postgres".into(), local: false }]);
    }
}
