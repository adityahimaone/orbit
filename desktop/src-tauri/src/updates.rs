//! Newer versions of this app, from the releases on GitHub. The app is not signed by Apple or
//! Microsoft, so what counts is the connection to GitHub and the sums of the release: the same
//! as downloading it by hand. curl is a part of macOS and Windows and knows the proxy and
//! certificates of the system, so the app brings no network code of its own.
use crate::{
    core::{Core, clock},
    os, show,
};
use serde::Serialize;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    ffi::OsStr,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};
use tauri::{AppHandle, Manager};

const LIST: &str = "https://api.github.com/repos/adityahimaone/orbit/releases?per_page=50";
const FILES: &str = "https://github.com/adityahimaone/orbit/releases/download/desktop-v";
const DAY: i64 = 86_400;
const HOUR: i64 = 3600;
const MAX_LIST: &str = "8000000";
const MAX_FILE: &str = "200000000";

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Stage {
    Ready,
    Busy,
    Failed,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Update {
    pub version: String,
    pub stage: Stage,
    #[serde(skip)]
    file: String,
}

type Version = (u32, u32, u32);

fn version(s: &str) -> Option<Version> {
    let mut p = s.split('.').map(|x| x.parse::<u32>().ok());
    let v = (p.next()??, p.next()??, p.next()??);
    p.next().is_none().then_some(v)
}

/// The newest release of the app that has a file for this system and is newer than `own`.
fn newest(list: &Value, own: &str, ending: &str) -> Option<Update> {
    let own = version(own)?;
    let all = list.as_array()?.iter().filter(|r| r["draft"] != true && r["prerelease"] != true);
    let (_, v, file) = all
        .filter_map(|r| {
            let v = r["tag_name"].as_str()?.strip_prefix("desktop-v")?;
            let names: Vec<_> = r["assets"].as_array()?.iter().filter_map(|a| a["name"].as_str()).collect();
            let file = names.iter().find(|n| n.ends_with(ending) && plain(n))?;
            names.contains(&"SHA256SUMS").then_some((version(v)?, v, *file))
        })
        .filter(|x| x.0 > own)
        .max_by_key(|x| x.0)?;
    Some(Update { version: v.into(), stage: Stage::Ready, file: file.into() })
}

/// A name that is safe in an address and as a file.
fn plain(name: &str) -> bool {
    !name.starts_with('.') && name.chars().all(|c| c.is_ascii_alphanumeric() || "._-".contains(c))
}

fn sum_of<'a>(sums: &'a str, file: &str) -> Option<&'a str> {
    sums.lines().filter_map(|l| l.split_once(char::is_whitespace)).find(|(_, f)| f.trim().trim_start_matches('*') == file).map(|(s, _)| s)
}

fn curl(url: &str, max: &str, to: Option<&Path>) -> Option<Vec<u8>> {
    let mut args: Vec<&OsStr> =
        ["-fsSL", "--proto", "=https", "--proto-redir", "=https", "--max-redirs", "5", "--connect-timeout", "20", "--max-time", "900", "--max-filesize", max, "-A", "orbit-desktop"]
            .map(OsStr::new)
            .into();
    if let Some(p) = to {
        args.extend([OsStr::new("-o"), p.as_os_str()]);
    }
    args.extend([OsStr::new("--"), OsStr::new(url)]);
    let out = os::command(os::CURL).args(args).output().ok()?;
    out.status.success().then_some(out.stdout)
}

fn own(app: &AppHandle) -> String {
    app.package_info().version.to_string()
}

/// Asks GitHub. An error when it could not be asked.
pub fn check(app: &AppHandle) -> Result<(), String> {
    let core = app.state::<Arc<Core>>();
    let list = curl(LIST, MAX_LIST, None).and_then(|b| serde_json::from_slice(&b).ok()).ok_or("no_github")?;
    let found = newest(&list, &own(app), os::INSTALLER);
    let mut s = core.state();
    if s.update.as_ref().is_none_or(|u| u.stage != Stage::Busy) {
        s.update = found;
    }
    Ok(())
}

/// When GitHub is asked again.
#[derive(Default)]
pub struct Next(Mutex<i64>);

/// Once a day, and after an hour when that failed.
pub fn daily(app: &AppHandle) {
    let core = app.state::<Arc<Core>>();
    let on = core.state().settings.on("updates");
    let next = app.state::<Next>();
    let mut at = next.0.lock().unwrap_or_else(|e| e.into_inner());
    if !on {
        core.state().update = None;
        *at = 0;
    } else if clock() >= *at {
        *at = clock() + HOUR;
        let app = app.clone();
        std::thread::spawn(move || {
            if check(&app).is_ok() {
                *app.state::<Next>().0.lock().unwrap_or_else(|e| e.into_inner()) = clock() + DAY;
                show(&app);
            }
        });
    }
}

/// Downloads the new version, checks it and starts it. When it worked, this program ends.
pub fn install(app: &AppHandle) -> Result<(), String> {
    let core = app.state::<Arc<Core>>().inner().clone();
    let u = {
        let mut s = core.state();
        if !s.settings.on("updates") {
            return Err("module_off".into());
        }
        // What waits only in memory would be gone.
        if !s.settings.keep && s.waits() > 0 {
            return Err("still_waits".into());
        }
        let u = s.update.as_mut().ok_or("not_found")?;
        if u.stage == Stage::Busy {
            return Ok(());
        }
        u.stage = Stage::Busy;
        u.clone()
    };
    show(app);
    let done = fetch(&u).and_then(|f| {
        core.keep();
        os::replace(&f, &u.version)
    });
    match done {
        Ok(()) => app.exit(0),
        Err(_) => {
            if let Some(u) = core.state().update.as_mut() {
                u.stage = Stage::Failed;
            }
            show(app);
        }
    }
    done
}

fn fetch(u: &Update) -> Result<PathBuf, String> {
    let base = format!("{FILES}{}/", u.version);
    let dir = std::env::temp_dir().join(format!("orbit-update-{}-{}", std::process::id(), clock()));
    // A new folder of this user, so nobody can put another file there in between.
    os::own_folder(&dir).map_err(|_| "not_saved")?;
    let sums = curl(&format!("{base}SHA256SUMS"), MAX_LIST, None).ok_or("no_github")?;
    let sums = String::from_utf8_lossy(&sums).into_owned();
    let want = sum_of(&sums, &u.file).ok_or("bad_file")?;
    let file = dir.join(&u.file);
    curl(&format!("{base}{}", u.file), MAX_FILE, Some(&file)).ok_or("no_github")?;
    let got: String = Sha256::digest(std::fs::read(&file).map_err(|_| "not_saved")?).iter().map(|b| format!("{b:02x}")).collect();
    if got.eq_ignore_ascii_case(want) { Ok(file) } else { Err("bad_file".into()) }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn finds_the_newest_release_of_the_app() {
        let r = |tag: &str, files: &[&str]| json!({ "tag_name": tag, "draft": false, "prerelease": false, "assets": files.iter().map(|n| json!({ "name": n })).collect::<Vec<_>>() });
        let all = &["Orbit_1_aarch64.dmg", "Orbit_1_x64-setup.exe", "SHA256SUMS"][..];
        let mut list = json!([
            r("v9.0.0", all),
            r("desktop-v0.9.0", all),
            r("desktop-v0.10.0", all),
            r("desktop-v0.11.0", &all[1..]),
            r("desktop-v0.12.0", &all[..2]),
            r("desktop-vx", all),
            r("desktop-v0.13.0", all)
        ]);
        list[6]["draft"] = true.into();
        assert_eq!(newest(&list, "0.2.0", ".dmg").unwrap().version, "0.10.0");
        assert_eq!(newest(&list, "0.2.0", "-setup.exe").unwrap().version, "0.11.0");
        assert_eq!(newest(&list, "0.10.0", ".dmg"), None);
        assert_eq!(newest(&json!({ "message": "limit" }), "0.1.0", ".dmg"), None);
        assert_eq!(newest(&json!([r("desktop-v1.0.0", &["../a.dmg", "SHA256SUMS"])]), "0.1.0", ".dmg"), None);
    }

    #[test]
    fn reads_the_sums() {
        let s = "aa  Orbit.dmg\nbb *Orbit-setup.exe\n";
        assert_eq!((sum_of(s, "Orbit.dmg"), sum_of(s, "Orbit-setup.exe"), sum_of(s, "Orbit")), (Some("aa"), Some("bb"), None));
    }
}
