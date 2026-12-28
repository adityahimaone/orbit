//! The orbit-link that comes with the app: it sets this computer up, and replaces an older one.
use crate::{link, os};
use serde_json::{Value, json};
use std::{io::Write, path::PathBuf, process::Stdio, sync::OnceLock};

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
    let bin = file().ok_or("no_engine")?;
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
