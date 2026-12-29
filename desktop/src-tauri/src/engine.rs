//! The orbit-link that comes with the app: it sets this computer up, and replaces an older one.
use crate::{link, os};
use serde_json::{Value, json};
use std::{
    io::Write,
    path::{Path, PathBuf},
    process::Stdio,
    sync::{Mutex, OnceLock},
};

fn file() -> Option<PathBuf> {
    if let Some(p) = std::env::var_os("ORBIT_LINK_BIN").filter(|_| cfg!(debug_assertions)) {
        return Some(p.into());
    }
    let name = format!("orbit-link{}", std::env::consts::EXE_SUFFIX);
    Some(std::env::current_exe().ok()?.parent()?.join(name)).filter(|p| p.is_file())
}

/// Asks the program itself, not the copy that runs. What it is told goes through its input,
/// because other programs can see arguments.
pub fn ask(op: &str, args: Value) -> Result<Value, String> {
    run(&file().ok_or("no_engine")?, op, args)
}

fn run(bin: &Path, op: &str, args: Value) -> Result<Value, String> {
    let mut c = os::command(bin).arg("desk").stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().map_err(|_| "no_engine")?;
    let line = format!("{}\n", json!({ "op": op, "args": args }));
    c.stdin.take().ok_or("no_engine")?.write_all(line.as_bytes()).map_err(|_| "no_engine")?;
    let out = c.wait_with_output().map_err(|_| "no_engine")?;
    link::parse(&String::from_utf8_lossy(&out.stdout))
}

/// Version and time of the one in the app. It does not change while the app runs.
pub fn own() -> Value {
    static OWN: OnceLock<Value> = OnceLock::new();
    OWN.get_or_init(|| ask("version", Value::Null).unwrap_or(Value::Null)).clone()
}

/// Puts the one in the app in the place of an installed one that is older, and starts it. Says
/// whether it did. A computer that was never set up is left alone.
pub fn renew() -> bool {
    // At the start of the app and on "Start it" at the same time would copy twice.
    static ONE: Mutex<()> = Mutex::new(());
    let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
    if !os::link_installed() {
        return false;
    }
    let running = link::ask("status", Value::Null);
    // One that does not answer is stopped, or from before the app could ask. Its program says which.
    let installed = match &running {
        Err(_) => os::link_file().and_then(|f| run(&f, "version", Value::Null).ok()),
        Ok(_) => None,
    };
    outdated(&own(), &running, installed.as_ref()) && ask("install", Value::Null).is_ok()
}

fn outdated(own: &Value, running: &Result<Value, String>, installed: Option<&Value>) -> bool {
    let built = |v: &Value| v["built"].as_i64().unwrap_or(0);
    let own = built(own);
    match running {
        // An agent that works would be cut off, and a pause would end.
        Ok(s) => own > built(s) && s["paused"] != true && s["runs"].as_array().is_none_or(|r| r.is_empty()),
        // A program that can not say its version is from before the app could ask.
        Err(code) => code == "stopped" && own > 0 && installed.is_none_or(|v| own > built(v)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn renews_only_an_older_one() {
        let at = |built: i64| json!({ "built": built, "runs": [] });
        let stopped = Err("stopped".to_string());
        assert!(outdated(&at(5), &Ok(at(4)), None));
        assert!(!outdated(&at(5), &Ok(at(5)), None));
        assert!(!outdated(&at(5), &Ok(at(6)), None));
        assert!(!outdated(&at(5), &Ok(json!({ "built": 4, "runs": ["a"] })), None));
        assert!(!outdated(&at(5), &Ok(json!({ "built": 4, "paused": true })), None));
        assert!(outdated(&at(5), &stopped, None));
        assert!(outdated(&at(5), &stopped, Some(&at(4))));
        assert!(!outdated(&at(5), &stopped, Some(&at(5))));
        assert!(!outdated(&at(0), &stopped, None));
        assert!(!outdated(&Value::Null, &stopped, None));
        assert!(!outdated(&at(5), &Err("link_lost".into()), None));
    }
}
