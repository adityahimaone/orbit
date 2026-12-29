//! The app's side of the root helper: ask it, install it, take it away.
#[cfg(target_os = "macos")]
use orbit_care::helper::{PROGRAM, SOCKET, VERSION, as_admin, install_script, remove_script};
use orbit_care::helper::{Reply, Request};

#[cfg(target_os = "macos")]
pub fn ask(r: &Request) -> Result<Reply, String> {
    use std::{
        io::{BufRead, BufReader, Read, Write},
        os::unix::net::UnixStream,
        time::Duration,
    };
    let mut c = UnixStream::connect(SOCKET).map_err(|_| "no_helper")?;
    let _ = c.set_read_timeout(Some(Duration::from_secs(20)));
    let _ = c.set_write_timeout(Some(Duration::from_secs(2)));
    let mut line = serde_json::to_vec(r).map_err(|_| "bad_request")?;
    line.push(b'\n');
    c.write_all(&line).map_err(|_| "no_helper")?;
    let mut back = String::new();
    BufReader::new((&c).take(64 * 1024)).read_line(&mut back).map_err(|_| "no_helper")?;
    let reply: Reply = serde_json::from_str(&back).map_err(|_| "no_helper")?;
    if reply.ok { Ok(reply) } else { Err(if reply.code.is_empty() { "refused".into() } else { reply.code }) }
}

#[cfg(not(target_os = "macos"))]
pub fn ask(_: &Request) -> Result<Reply, String> {
    Err("not_here".into())
}

/// The one that came with the app.
#[cfg(target_os = "macos")]
fn bundled() -> Option<std::path::PathBuf> {
    if let Some(p) = std::env::var_os("ORBIT_HELPER_BIN").filter(|_| cfg!(debug_assertions)) {
        return Some(p.into());
    }
    Some(std::env::current_exe().ok()?.parent()?.join("orbit-helper")).filter(|p| p.is_file())
}

#[cfg(target_os = "macos")]
fn sum(p: &std::path::Path) -> Option<String> {
    use sha2::{Digest, Sha256};
    Some(Sha256::digest(std::fs::read(p).ok()?).iter().map(|b| format!("{b:02x}")).collect())
}

/// What there is to say about it, for the page.
pub fn installed() -> bool {
    #[cfg(target_os = "macos")]
    return std::path::Path::new(PROGRAM).exists();
    #[cfg(not(target_os = "macos"))]
    false
}

pub fn about() -> serde_json::Value {
    #[cfg(target_os = "macos")]
    {
        let reply = ask(&Request::Status).ok();
        let own = bundled();
        serde_json::json!({
            "installed": std::path::Path::new(PROGRAM).exists(),
            "running": reply.is_some(),
            "old": reply.as_ref().is_some_and(|r| r.version < VERSION),
            "bundled": own.is_some(),
            "sum": own.as_deref().and_then(sum),
            "gave": reply.as_ref().and_then(|r| r.gave),
        })
    }
    #[cfg(not(target_os = "macos"))]
    serde_json::json!({ "installed": false, "running": false, "old": false, "bundled": false, "sum": null, "gave": null })
}

/// macOS asks for the password of an administrator.
#[cfg(target_os = "macos")]
fn as_administrator(script: &str, why: &str) -> Result<(), String> {
    let out = std::process::Command::new("/usr/bin/osascript").arg("-e").arg(as_admin(script, why)).output().map_err(|_| "not_started")?;
    if out.status.success() {
        return Ok(());
    }
    // -128: the dialog was closed.
    Err(if String::from_utf8_lossy(&out.stderr).contains("-128") { "not_confirmed" } else { "not_installed_helper" }.into())
}

#[cfg(target_os = "macos")]
pub fn install(why: &str) -> Result<(), String> {
    use std::os::unix::fs::MetadataExt;
    let from = bundled().ok_or("no_helper_here")?;
    let hash = sum(&from).ok_or("no_helper_here")?;
    let uid = std::env::home_dir().and_then(|h| std::fs::metadata(h).ok()).map(|m| m.uid()).filter(|&u| u != 0).ok_or("not_installed_helper")?;
    as_administrator(&install_script(&from.to_string_lossy(), &hash, uid), why)
}

#[cfg(target_os = "macos")]
pub fn remove(why: &str) -> Result<(), String> {
    as_administrator(&remove_script(), why)
}

#[cfg(not(target_os = "macos"))]
pub fn install(_: &str) -> Result<(), String> {
    Err("not_here".into())
}
#[cfg(not(target_os = "macos"))]
pub fn remove(_: &str) -> Result<(), String> {
    Err("not_here".into())
}
