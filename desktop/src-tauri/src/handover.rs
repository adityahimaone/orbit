//! Sets a new computer up from one that is connected. orbit-link locks the values with a code,
//! Tailscale carries the file, and this side of the app sees neither of the values.
use crate::{engine, os};
use serde::Serialize;
use serde_json::{Value, json};
use std::{
    io::Write,
    path::{Path, PathBuf},
    process::Stdio,
    time::{Duration, Instant},
};

const NAME: &str = "orbit-setup-";
const END: &str = ".orbit";
const MOST: u64 = 16 * 1024;
/// As long as the code holds, and a little for clocks that differ.
const FRESH: Duration = Duration::from_secs(20 * 60);

#[derive(Serialize, Debug, PartialEq, Clone)]
pub struct Near {
    id: String,
    name: String,
    os: &'static str,
}

fn parse(v: &Value) -> Vec<Near> {
    /// What Tailscale calls a computer that takes files from here: on, and of the same owner.
    const TAKES: u64 = 1;
    let peers = v["Peer"].as_object().into_iter().flat_map(|p| p.values());
    let mut all: Vec<_> = peers
        .filter(|p| p["Online"] == true && p["UserID"] == v["Self"]["UserID"] && p["TaildropTarget"].as_u64() == Some(TAKES))
        .filter_map(|p| {
            let os = match p["OS"].as_str()? {
                "windows" => "windows",
                "macOS" => "macos",
                _ => return None,
            };
            let id = p["TailscaleIPs"].as_array()?.iter().filter_map(|i| i.as_str()).find(|i| i.parse::<std::net::Ipv4Addr>().is_ok())?;
            let name = p["DNSName"].as_str().and_then(|n| n.split('.').next()).filter(|n| !n.is_empty()).or(p["HostName"].as_str())?;
            Some(Near { id: id.into(), name: name.into(), os })
        })
        .collect();
    all.sort_by(|a, b| a.name.cmp(&b.name));
    all
}

/// The other computers of the owner that can get a file now.
pub fn near() -> Result<Vec<Near>, String> {
    let out = os::command(os::tailscale().ok_or("no_tailscale")?).args(["status", "--json"]).env("TAILSCALE_BE_CLI", "1").output().map_err(|_| "no_tailscale")?;
    let v: Value = serde_json::from_slice(&out.stdout).map_err(|_| "no_tailscale")?;
    if v["BackendState"] == "Running" { Ok(parse(&v)) } else { Err("no_tailscale".into()) }
}

/// Sends the setup to one of them. The answer is the code to type there.
pub fn send(id: &str) -> Result<String, String> {
    if !near()?.iter().any(|n| n.id == id) {
        return Err("not_found".into());
    }
    let made = engine::ask("pack", Value::Null)?;
    let (code, file) = (made["code"].as_str().ok_or("failed")?, made["file"].as_str().ok_or("failed")?);
    let name = format!("{NAME}{}{END}", std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs()));
    // Through its input, so that the file is never on this disk.
    let mut c = os::command(os::tailscale().ok_or("no_tailscale")?)
        .args(["file", "cp", "--name", &name, "-", &format!("{id}:")])
        .env("TAILSCALE_BE_CLI", "1")
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "no_tailscale")?;
    let wrote = c.stdin.take().is_some_and(|mut i| i.write_all(file.as_bytes()).is_ok());
    let end = Instant::now() + Duration::from_secs(45);
    loop {
        match c.try_wait() {
            Ok(Some(s)) if s.success() && wrote => return Ok(code.into()),
            Ok(None) if Instant::now() < end => std::thread::sleep(Duration::from_millis(100)),
            _ => break,
        }
    }
    let _ = c.kill();
    let _ = c.wait();
    Err("not_sent".into())
}

/// The newest setup that arrived in `folder`, if it is recent.
pub fn arrived(folder: &Path) -> Option<PathBuf> {
    let all = std::fs::read_dir(folder).ok()?.flatten().filter_map(|e| {
        let name = e.file_name();
        let name = name.to_str()?;
        // It does not follow links.
        let m = e.metadata().ok()?;
        let old = m.modified().ok()?.elapsed().unwrap_or_default() > FRESH;
        (name.starts_with(NAME) && name.ends_with(END) && m.is_file() && m.len() <= MOST && !old).then(|| (m.modified().ok(), e.path()))
    });
    all.max().map(|(_, p)| p)
}

/// Opens it with the code, saves what is in it and removes the file.
pub fn take(folder: &Path, code: &str) -> Result<Value, String> {
    let path = arrived(folder).ok_or("no_setup_file")?;
    let file = std::fs::read_to_string(&path).map_err(|_| "no_setup_file")?;
    let done = engine::ask("unpack", json!({ "file": file, "code": code }));
    if done.is_ok() || done.as_ref().is_err_and(|e| e == "too_late") {
        let _ = std::fs::remove_file(path);
    }
    done
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lists_only_own_computers_that_take_files() {
        let peer = |name: &str, os: &str, user: u64, online: bool, takes: u64| json!({ "HostName": name, "DNSName": format!("{name}.tail.ts.net."), "OS": os, "UserID": user, "Online": online, "TaildropTarget": takes, "TailscaleIPs": ["fd7a::2", "100.64.0.2"] });
        let v = json!({ "Self": { "UserID": 7 }, "Peer": {
            "a": peer("pc", "windows", 7, true, 1), "b": peer("mac", "macOS", 7, true, 1), "c": peer("vps", "linux", 7, true, 1),
            "d": peer("friend", "windows", 8, true, 1), "e": peer("off", "windows", 7, false, 1), "f": peer("tagged", "windows", 7, true, 9) } });
        let names: Vec<_> = parse(&v).into_iter().map(|n| (n.name, n.id, n.os)).collect();
        assert_eq!(names, [("mac".into(), "100.64.0.2".into(), "macos"), ("pc".to_string(), "100.64.0.2".to_string(), "windows")]);
        assert!(parse(&json!({})).is_empty());
    }

    #[test]
    fn finds_the_newest_file_that_arrived() {
        let dir = std::env::temp_dir().join(format!("orbit-handover-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        assert_eq!(arrived(&dir), None);
        let put = |name: &str, size: usize, age: u64| {
            let p = dir.join(name);
            std::fs::write(&p, vec![b'x'; size]).unwrap();
            std::fs::File::options().write(true).open(&p).unwrap().set_modified(std::time::SystemTime::now() - Duration::from_secs(age)).unwrap();
            p
        };
        put("orbit-setup-1.orbit", 10, 3600);
        put("orbit-setup-2.txt", 10, 0);
        put("orbit-setup-3.orbit", MOST as usize + 1, 0);
        std::fs::create_dir_all(dir.join("orbit-setup-4.orbit")).unwrap();
        assert_eq!(arrived(&dir), None);
        put("orbit-setup-5.orbit", 10, 60);
        // Windows and macOS put a number behind a name that is there already.
        let last = put("orbit-setup-5 (1).orbit", 10, 5);
        assert_eq!(arrived(&dir), Some(last));
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
