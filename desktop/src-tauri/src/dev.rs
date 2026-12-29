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

fn on(core: &Core) -> Result<(), String> {
    if core.state().hidden {
        return Err("hidden".into());
    }
    if core.state().settings.on("dev") { Ok(()) } else { Err("module_off".into()) }
}

#[tauri::command(async)]
pub fn dev_about(core: Kept, shown: State<Shown>) -> Result<Value, String> {
    on(&core)?;
    if !cfg!(target_os = "macos") {
        return Ok(json!({ "ports": null, "containers": null }));
    }
    let open = run(&["/usr/sbin/lsof"], &["-nP", "-iTCP", "-sTCP:LISTEN", "-F", "pcn"]).map(|o| ports(&o)).unwrap_or_default();
    *shown.0.lock().map_err(|_| "failed")? = open.iter().map(|p| p.pid).collect();
    let containers = run(&["/usr/local/bin/docker", "/opt/homebrew/bin/docker"], &["ps", "--format", "{{.Names}}\t{{.Image}}\t{{.Status}}"]).map(|o| {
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
    let ok = Command::new("/bin/kill").args(["-TERM", &pid.to_string()]).status().is_ok_and(|s| s.success());
    if ok { Ok(()) } else { Err("not_stopped".into()) }
}

#[tauri::command(async)]
pub fn dev_usage(core: Kept) -> Result<Value, String> {
    on(&core)?;
    core.orbit("usage", json!({}))
}

#[cfg(test)]
mod tests {
    use super::{Port, ports};

    #[test]
    fn reads_what_listens() {
        let out = "p42\ncnode\nf20\nn127.0.0.1:5173\nf21\nn[::1]:5173\np7\ncpostgres\nf3\nn*:5432\n";
        assert_eq!(ports(out), [Port { port: 5173, pid: 42, name: "node".into(), local: true }, Port { port: 5432, pid: 7, name: "postgres".into(), local: false }]);
    }
}
