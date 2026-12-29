//! The orbit-link that comes with the app: it sets this computer up, and replaces an older one.
use crate::{link, os};
use serde_json::{Value, json};
use std::{
    io::Write,
    path::{Path, PathBuf},
    process::Stdio,
    sync::{Mutex, OnceLock},
    time::{Duration, Instant},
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
    if let Some(v) = OWN.get() {
        return v.clone();
    }
    // A failure is not kept: the first start of a new program can be held up by a virus scanner.
    match ask("version", Value::Null) {
        Ok(v) => OWN.get_or_init(|| v).clone(),
        Err(_) => Value::Null,
    }
}

/// How long a program that was just started may take until it answers.
pub const PATIENCE: Duration = Duration::from_secs(20);

/// Makes sure that Orbit Link runs here and is not older than the one in the app. An error is the
/// code of what stands in the way, `not_installed` on a computer that was never set up.
pub fn connect() -> Result<(), String> {
    // At the start of the app and on "Start it" at the same time would copy twice.
    static ONE: Mutex<()> = Mutex::new(());
    let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
    let running = link::ask("status", Value::Null);
    let installed = os::link_installed();
    // One that does not answer is stopped, or from before the app could ask. Its program says which.
    let version = match &running {
        Err(_) if installed => os::link_file().and_then(|f| run(&f, "version", Value::Null).ok()),
        _ => None,
    };
    let todo = plan(&own(), &running, installed, version.as_ref(), || registered(&ask("about", Value::Null).unwrap_or(Value::Null)));
    match todo {
        Todo::Nothing => return Ok(()),
        Todo::SetUp => return Err("not_installed".into()),
        Todo::Start => os::start_link()?,
        Todo::Install => {
            if let Err(why) = ask("install", Value::Null) {
                // The one that is there may still do.
                if running.is_ok() || !installed || os::start_link().is_err() || answers(PATIENCE / 4).is_err() {
                    return Err(why);
                }
                return Ok(());
            }
        }
    }
    answers(PATIENCE)
}

/// Waits until Orbit Link answers. `silent`: it does not, so it ended again.
pub fn answers(at_most: Duration) -> Result<(), String> {
    let end = Instant::now() + at_most;
    while link::ask("status", Value::Null).is_err_and(|e| e == "stopped") {
        if Instant::now() > end {
            return Err("silent".into());
        }
        std::thread::sleep(Duration::from_millis(250));
    }
    Ok(())
}

/// This computer has its key and all that Orbit Link needs, so it was set up before.
fn registered(about: &Value) -> bool {
    let text = |k: &str| about[k].as_str().is_some_and(|v| !v.is_empty());
    text("key") && text("url") && about["id"] == true && about["secret"] == true
}

#[derive(Debug, PartialEq)]
enum Todo {
    Nothing,
    Start,
    Install,
    SetUp,
}

fn plan(own: &Value, running: &Result<Value, String>, installed: bool, version: Option<&Value>, registered: impl Fn() -> bool) -> Todo {
    let stopped = running.as_ref().is_err_and(|e| e == "stopped");
    match installed {
        true if outdated(own, running, version) => Todo::Install,
        true if stopped => Todo::Start,
        false if stopped => {
            if registered() {
                Todo::Install
            } else {
                Todo::SetUp
            }
        }
        // It answers, also when someone started it by hand.
        _ => Todo::Nothing,
    }
}

/// When to try again while it stays stopped: soon at first, later once an hour.
#[derive(Default)]
pub struct Again {
    tries: u32,
    next: i64,
}
impl Again {
    pub fn due(&mut self, stopped: bool, now: i64) -> bool {
        if !stopped {
            *self = Again::default();
            return false;
        }
        if now < self.next {
            return false;
        }
        self.next = now + [60, 300, 900].get(self.tries as usize).copied().unwrap_or(3600);
        self.tries += 1;
        true
    }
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

    #[test]
    fn finds_what_to_do() {
        let at = |built: i64| json!({ "built": built, "runs": [] });
        let stopped = Err("stopped".to_string());
        let (yes, no) = (|| true, || false);
        assert_eq!(plan(&at(5), &Ok(at(5)), true, None, no), Todo::Nothing);
        assert_eq!(plan(&at(5), &Ok(at(4)), true, None, no), Todo::Install);
        assert_eq!(plan(&at(5), &stopped, true, Some(&at(5)), no), Todo::Start);
        assert_eq!(plan(&at(5), &stopped, true, Some(&at(4)), no), Todo::Install);
        // Started by hand: it is left alone.
        assert_eq!(plan(&at(5), &Ok(at(4)), false, None, yes), Todo::Nothing);
        // Set up once, but nothing starts it at login.
        assert_eq!(plan(&at(5), &stopped, false, None, yes), Todo::Install);
        assert_eq!(plan(&at(5), &stopped, false, None, no), Todo::SetUp);
        assert_eq!(plan(&at(5), &Err("link_lost".into()), true, None, yes), Todo::Nothing);
    }

    #[test]
    fn knows_a_computer_that_was_set_up() {
        let all = json!({ "key": "k", "url": "https://orbit.example.com", "id": true, "secret": true });
        assert!(registered(&all));
        for (k, v) in [("key", json!("")), ("url", json!("")), ("id", json!(false)), ("secret", json!(false))] {
            let mut less = all.clone();
            less[k] = v;
            assert!(!registered(&less), "{k}");
        }
        assert!(!registered(&Value::Null));
    }

    #[test]
    fn tries_again_less_often() {
        let mut a = Again::default();
        let tries: Vec<i64> = (0..10_000).filter(|&t| a.due(true, t)).collect();
        assert_eq!(tries, [0, 60, 360, 1260, 4860, 8460]);
        assert!(!a.due(false, 10_000));
        assert!(a.due(true, 10_001));
    }

    /// Runs only where `ORBIT_TRY_LINK` says that this computer may be changed: in CI, after an
    /// old Orbit Link was installed there.
    #[test]
    fn replaces_and_starts_the_real_one() {
        if std::env::var_os("ORBIT_TRY_LINK").is_none() {
            return;
        }
        assert_eq!(connect(), Ok(()));
        let look = || link::ask("status", Value::Null).unwrap();
        let mut s = look();
        // Until it has read its files.
        while s["config"] == "" {
            std::thread::sleep(Duration::from_millis(100));
            s = look();
        }
        assert_eq!(s["built"], own()["built"], "{s}");
        println!("Orbit Link answers: {s}");
        assert_eq!(connect(), Ok(()));
    }
}
