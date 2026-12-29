//! Talks to orbit-link on this computer: one line of JSON there, one line back. It is a socket
//! file of this user, never a port. orbit-link passes on what is about Orbit.
use serde_json::{Value, json};
use std::{
    io::{BufRead, BufReader, Read, Seek, SeekFrom, Write},
    path::PathBuf,
    time::Duration,
};

#[cfg(unix)]
use std::os::unix::net::UnixStream;
#[cfg(windows)]
use uds_windows::UnixStream;

/// A little longer than orbit-link waits for Orbit.
const PATIENCE: Duration = Duration::from_secs(30);
const MAX_ANSWER: u64 = 4 * 1024 * 1024;

/// Same place as internal/link/place.go.
pub fn socket() -> PathBuf {
    if let Some(p) = std::env::var_os("ORBIT_LINK_DESK") {
        return p.into();
    }
    folder().join("desk.sock")
}

fn folder() -> PathBuf {
    #[cfg(windows)]
    let base = std::env::var_os("AppData").map(PathBuf::from).unwrap_or_default();
    #[cfg(not(windows))]
    let base = std::env::home_dir().unwrap_or_default().join("Library/Application Support");
    base.join("orbit-link")
}

/// The last lines of its log, for when it does not run.
pub fn last_log() -> Vec<String> {
    const MOST: u64 = 32 * 1024;
    let read = || -> std::io::Result<Vec<u8>> {
        let mut f = std::fs::File::open(folder().join("link.log"))?;
        let from = f.metadata()?.len().saturating_sub(MOST);
        f.seek(SeekFrom::Start(from))?;
        let mut b = vec![];
        f.take(MOST).read_to_end(&mut b)?;
        Ok(b)
    };
    let b = read().unwrap_or_default();
    let text = String::from_utf8_lossy(&b);
    let lines: Vec<&str> = text.lines().collect();
    lines[lines.len().saturating_sub(100)..].iter().map(|l| l.to_string()).collect()
}

/// Asks once. An error is a code: `stopped` when nothing answers here, or what the other side said.
pub fn ask(op: &str, args: Value) -> Result<Value, String> {
    let mut s = UnixStream::connect(socket()).map_err(|_| "stopped")?;
    let _ = s.set_read_timeout(Some(PATIENCE));
    let _ = s.set_write_timeout(Some(PATIENCE));
    let mut line = json!({ "op": op, "args": args }).to_string();
    line.push('\n');
    s.write_all(line.as_bytes()).map_err(|_| "stopped")?;
    let mut answer = String::new();
    // From here on it may have been done, so a broken answer is not the same as `stopped`.
    BufReader::new(s.take(MAX_ANSWER)).read_line(&mut answer).map_err(|_| "link_lost")?;
    parse(&answer)
}

pub fn parse(answer: &str) -> Result<Value, String> {
    let mut v: Value = serde_json::from_str(answer).map_err(|_| "link_lost")?;
    if v["ok"] == true {
        return Ok(v["result"].take());
    }
    Err(v["code"].as_str().unwrap_or("failed").to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_answers() {
        assert_eq!(parse(r#"{"ok":true,"result":{"a":1}}"#), Ok(json!({"a":1})));
        assert_eq!(parse(r#"{"ok":false,"code":"desk_off","message":""}"#), Err("desk_off".into()));
        assert_eq!(parse(r#"{"ok":false}"#), Err("failed".into()));
        assert_eq!(parse(""), Err("link_lost".into()));
    }
}
