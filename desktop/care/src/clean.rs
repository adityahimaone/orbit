//! The cleaner: rules say where to look, a scan says what is there, and only what the owner
//! picked from that scan is moved. Rules are part of the program and are never downloaded.
use crate::guard;
use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet,
    fs, io,
    path::{Path, PathBuf},
    process::Command,
    sync::atomic::{AtomicBool, Ordering},
    time::{SystemTime, UNIX_EPOCH},
};

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Group {
    System,
    Browser,
    Developer,
}

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Risk {
    /// Comes back by itself.
    Safe,
    /// Comes back with a download or a build.
    Check,
    /// The owner's own file, or something that does not come back.
    Careful,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Action {
    Trash,
    Delete,
}

#[derive(Clone, Copy, Debug)]
pub enum Find {
    /// Each thing inside the folder is one find.
    Inside(&'static str),
    /// The folder is one find.
    Whole(&'static str),
    /// Files in a folder that end in one of these.
    Files(&'static str, &'static [&'static str]),
    /// Folders of this name in projects, when the project has the other file and rests.
    Built(&'static str, &'static str),
    /// Git worktrees of Orbit that hold nothing that is only there.
    Worktrees,
    /// Folders of these names in each profile of a browser.
    Profiles(&'static str, &'static [&'static str]),
}

pub struct Rule {
    pub id: &'static str,
    pub group: Group,
    pub find: &'static [Find],
    pub risk: Risk,
    pub action: Action,
    /// Untouched for this many days.
    pub days: u32,
    /// Not while one of these programs runs.
    pub closed: &'static [&'static str],
    /// Ticked when the list first shows.
    pub ticked: bool,
}

const RULE: Rule = Rule { id: "", group: Group::System, find: &[], risk: Risk::Safe, action: Action::Delete, days: 0, closed: &[], ticked: true };
const DEV: Rule = Rule { group: Group::Developer, risk: Risk::Check, ticked: false, ..RULE };
const WEB: Rule = Rule { group: Group::Browser, ..RULE };
/// A project that changed within this many days is in use.
const RESTS: u32 = 30;

#[cfg(not(windows))]
pub const RULES: &[Rule] = &[
    Rule { id: "caches", find: &[Find::Inside("Library/Caches")], ..RULE },
    Rule { id: "logs", find: &[Find::Inside("Library/Logs")], days: 7, ..RULE },
    Rule { id: "saved_state", find: &[Find::Inside("Library/Saved Application State")], days: 30, ..RULE },
    Rule { id: "installers", find: &[Find::Files("Downloads", &["dmg", "pkg", "iso", "xip"])], days: 14, action: Action::Trash, risk: Risk::Check, ticked: false, ..RULE },
    Rule { id: "trash", find: &[Find::Inside(".Trash")], risk: Risk::Careful, ticked: false, ..RULE },
    Rule { id: "chrome", find: &[Find::Whole("Library/Caches/Google/Chrome")], closed: &["Google Chrome"], ..WEB },
    Rule { id: "brave", find: &[Find::Whole("Library/Caches/BraveSoftware/Brave-Browser")], closed: &["Brave Browser"], ..WEB },
    Rule { id: "edge", find: &[Find::Whole("Library/Caches/Microsoft Edge")], closed: &["Microsoft Edge"], ..WEB },
    Rule { id: "arc", find: &[Find::Whole("Library/Caches/company.thebrowser.Browser")], closed: &["Arc"], ..WEB },
    Rule { id: "firefox", find: &[Find::Whole("Library/Caches/Firefox")], closed: &["firefox", "Firefox"], ..WEB },
    Rule { id: "safari", find: &[Find::Whole("Library/Caches/com.apple.Safari")], closed: &["Safari"], ..WEB },
    Rule { id: "derived_data", find: &[Find::Inside("Library/Developer/Xcode/DerivedData")], closed: &["Xcode"], ticked: true, ..DEV },
    Rule { id: "device_support", find: &[Find::Inside("Library/Developer/Xcode/iOS DeviceSupport")], days: 30, ..DEV },
    Rule { id: "simulator_caches", find: &[Find::Whole("Library/Developer/CoreSimulator/Caches")], closed: &["Simulator"], ..DEV },
    Rule { id: "npm", find: &[Find::Whole(".npm/_cacache"), Find::Whole("Library/Caches/Yarn"), Find::Whole(".yarn/cache"), Find::Whole(".bun/install/cache")], ticked: true, ..DEV },
    Rule { id: "pnpm", find: &[Find::Whole("Library/pnpm/store"), Find::Whole(".local/share/pnpm/store")], ..DEV },
    Rule { id: "homebrew", find: &[Find::Whole("Library/Caches/Homebrew")], ticked: true, ..DEV },
    Rule { id: "go_build", find: &[Find::Whole("Library/Caches/go-build")], ticked: true, ..DEV },
    Rule { id: "go_modules", find: &[Find::Whole("go/pkg/mod")], ..DEV },
    Rule { id: "cargo_cache", find: &[Find::Whole(".cargo/registry/cache"), Find::Whole(".cargo/registry/src")], ..DEV },
    Rule { id: "gradle", find: &[Find::Whole(".gradle/caches")], ..DEV },
    Rule { id: "pip", find: &[Find::Whole("Library/Caches/pip"), Find::Whole(".cache/uv")], ticked: true, ..DEV },
    Rule { id: "playwright", find: &[Find::Whole("Library/Caches/ms-playwright")], ..DEV },
    Rule { id: "node_modules", find: &[Find::Built("node_modules", "package.json")], days: RESTS, ..DEV },
    Rule { id: "rust_target", find: &[Find::Built("target", "Cargo.toml")], days: RESTS, ..DEV },
    Rule { id: "worktrees", find: &[Find::Worktrees], action: Action::Delete, ..DEV },
];

/// The same groups on Windows, where each program keeps its caches under AppData.
#[cfg(windows)]
pub const RULES: &[Rule] = &[
    Rule { id: "temp", find: &[Find::Inside("AppData/Local/Temp")], days: 2, ..RULE },
    Rule { id: "crash_dumps", find: &[Find::Inside("AppData/Local/CrashDumps")], days: 7, ..RULE },
    Rule { id: "error_reports", find: &[Find::Inside("AppData/Local/Microsoft/Windows/WER/ReportArchive"), Find::Inside("AppData/Local/Microsoft/Windows/WER/ReportQueue")], days: 7, ..RULE },
    Rule { id: "installers", find: &[Find::Files("Downloads", &["exe", "msi", "msix", "iso"])], days: 14, action: Action::Trash, risk: Risk::Check, ticked: false, ..RULE },
    Rule { id: "chrome", find: &[Find::Profiles("AppData/Local/Google/Chrome/User Data", CHROMIUM)], closed: &["chrome"], ..WEB },
    Rule { id: "edge", find: &[Find::Profiles("AppData/Local/Microsoft/Edge/User Data", CHROMIUM)], closed: &["msedge"], ..WEB },
    Rule { id: "brave", find: &[Find::Profiles("AppData/Local/BraveSoftware/Brave-Browser/User Data", CHROMIUM)], closed: &["brave"], ..WEB },
    Rule { id: "firefox", find: &[Find::Profiles("AppData/Local/Mozilla/Firefox/Profiles", &["cache2"])], closed: &["firefox"], ..WEB },
    Rule { id: "npm", find: &[Find::Whole("AppData/Local/npm-cache"), Find::Whole("AppData/Local/Yarn/Cache"), Find::Whole(".bun/install/cache")], ticked: true, ..DEV },
    Rule { id: "pnpm", find: &[Find::Whole("AppData/Local/pnpm/store")], ..DEV },
    Rule { id: "nuget", find: &[Find::Whole(".nuget/packages")], ..DEV },
    Rule { id: "go_build", find: &[Find::Whole("AppData/Local/go-build")], ticked: true, ..DEV },
    Rule { id: "go_modules", find: &[Find::Whole("go/pkg/mod")], ..DEV },
    Rule { id: "cargo_cache", find: &[Find::Whole(".cargo/registry/cache"), Find::Whole(".cargo/registry/src")], ..DEV },
    Rule { id: "gradle", find: &[Find::Whole(".gradle/caches")], ..DEV },
    Rule { id: "pip", find: &[Find::Whole("AppData/Local/pip/cache"), Find::Whole("AppData/Local/uv/cache")], ticked: true, ..DEV },
    Rule { id: "playwright", find: &[Find::Whole("AppData/Local/ms-playwright")], ..DEV },
    Rule { id: "node_modules", find: &[Find::Built("node_modules", "package.json")], days: RESTS, ..DEV },
    Rule { id: "rust_target", find: &[Find::Built("target", "Cargo.toml")], days: RESTS, ..DEV },
    Rule { id: "worktrees", find: &[Find::Worktrees], action: Action::Delete, ..DEV },
];
#[cfg(windows)]
const CHROMIUM: &[&str] = &["Cache", "Code Cache", "GPUCache"];

/// Folders of the caches that other rules list by themselves, or that must stay.
const OWN_CACHES: [&str; 14] = [
    "google",
    "bravesoftware",
    "microsoft edge",
    "company.thebrowser.browser",
    "firefox",
    "com.apple.safari",
    "homebrew",
    "go-build",
    "yarn",
    "pip",
    "ms-playwright",
    "cloudkit",
    "space.adityahimaone.orbit-desktop",
    "com.apple.homekit",
];
const PROJECT_DIRS: [&str; 7] = ["Development", "Developer", "Projects", "Code", "dev", "src", "source"];

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Found {
    pub id: u32,
    pub rule: &'static str,
    pub group: Group,
    pub risk: Risk,
    pub action: Action,
    pub name: String,
    pub path: PathBuf,
    pub size: u64,
    pub ticked: bool,
    /// Why it cannot go now: the program that has it open.
    pub busy: Option<&'static str>,
}

#[derive(Serialize, Default, Debug)]
pub struct Scan {
    pub found: Vec<Found>,
    /// Folders that macOS did not let us read. Full Disk Access opens them.
    pub closed: Vec<PathBuf>,
}

/// What a scan may look at.
pub struct Ground<'a> {
    pub home: &'a Path,
    /// Programs that run now.
    pub running: &'a [String],
    /// Worktrees of cards with no run on them.
    pub worktrees: &'a [PathBuf],
    pub off: &'a [String],
    pub cancel: &'a AtomicBool,
}

pub fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs())
}

#[cfg(unix)]
fn stamp(m: &fs::Metadata) -> (u64, Option<(u64, u64)>) {
    use std::os::unix::fs::MetadataExt;
    (m.blocks() * 512, (m.nlink() > 1 && !m.is_dir()).then(|| (m.dev(), m.ino())))
}
#[cfg(not(unix))]
fn stamp(m: &fs::Metadata) -> (u64, Option<(u64, u64)>) {
    (m.len(), None)
}

/// What a folder takes on the disk. Links are not followed and a file with two names counts once.
pub fn size(path: &Path, cancel: &AtomicBool) -> u64 {
    let mut seen = HashSet::new();
    let mut total = 0;
    let mut todo = vec![path.to_path_buf()];
    while let Some(p) = todo.pop() {
        if cancel.load(Ordering::Relaxed) {
            break;
        }
        let Ok(m) = fs::symlink_metadata(&p) else { continue };
        let (bytes, twin) = stamp(&m);
        if twin.is_none_or(|t| seen.insert(t)) {
            total += bytes;
        }
        if m.is_dir()
            && let Ok(all) = fs::read_dir(&p)
        {
            todo.extend(all.flatten().map(|e| e.path()));
        }
    }
    total
}

/// Days since it, or anything right inside it, last changed.
fn days_old(path: &Path) -> u32 {
    let changed = |p: &Path| fs::symlink_metadata(p).and_then(|m| m.modified()).ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_secs());
    let mut latest = changed(path).unwrap_or(u64::MAX);
    if let Ok(all) = fs::read_dir(path) {
        for e in all.flatten().take(500) {
            // Its own built folders say nothing about whether the work rests.
            if !matches!(e.file_name().to_str(), Some("node_modules" | "target" | ".git")) {
                latest = latest.max(changed(&e.path()).unwrap_or(0));
            }
        }
    }
    (now().saturating_sub(latest) / 86_400) as u32
}

fn git(dir: &Path, args: &[&str]) -> Option<String> {
    let out = Command::new("git").arg("-C").arg(dir).args(args).env("GIT_OPTIONAL_LOCKS", "0").output().ok()?;
    out.status.success().then(|| String::from_utf8_lossy(&out.stdout).into_owned())
}

/// Work that is only on this computer and not saved in git. A folder that is no repository has none
/// that git can know of.
fn unsaved(dir: &Path) -> bool {
    let inside = dir.ancestors().any(|a| a.join(".git").exists());
    inside && git(dir, &["status", "--porcelain"]).is_none_or(|s| !s.trim().is_empty())
}

/// Git removes ignored files with a worktree, and a `.env` is often only there.
fn has_secrets(dir: &Path) -> bool {
    git(dir, &["status", "--porcelain", "--ignored"]).is_none_or(|s| s.lines().any(|l| l.rsplit('/').find(|p| !p.is_empty()).is_some_and(|name| name.trim_start_matches("!! ").starts_with(".env"))))
}

/// Nothing changed, and its last commit is on another branch or on a server too.
pub fn spare(dir: &Path) -> bool {
    if !dir.join(".git").is_file() || unsaved(dir) || has_secrets(dir) {
        return false;
    }
    let Some(own) = git(dir, &["branch", "--show-current"]) else { return false };
    let Some(all) = git(dir, &["branch", "-a", "--format=%(refname:short)", "--contains", "HEAD"]) else { return false };
    all.lines().any(|b| !b.starts_with('(') && b != own.trim())
}

/// Projects up to three folders deep. Built folders are not looked into.
fn projects(home: &Path) -> Vec<PathBuf> {
    let mut out = vec![];
    let mut todo: Vec<(PathBuf, u8)> = PROJECT_DIRS.iter().map(|d| (home.join(d), 0)).filter(|(d, _)| d.is_dir()).collect();
    // The same folder under two spellings.
    let mut seen = HashSet::new();
    todo.retain(|(d, _)| d.canonicalize().is_ok_and(|c| seen.insert(c.to_string_lossy().to_lowercase())));
    while let Some((dir, depth)) = todo.pop() {
        out.push(dir.clone());
        if depth >= 3 {
            continue;
        }
        let Ok(all) = fs::read_dir(&dir) else { continue };
        for e in all.flatten() {
            let name = e.file_name();
            let name = name.to_string_lossy();
            if e.file_type().is_ok_and(|t| t.is_dir()) && !name.starts_with('.') && !matches!(&*name, "node_modules" | "target" | "vendor" | "dist" | "build") {
                todo.push((e.path(), depth + 1));
            }
        }
    }
    out
}

/// Where a scan is, so that the page can show it.
#[derive(Serialize, Clone, Debug)]
pub struct Step {
    pub rule: &'static str,
    /// Rules finished and in all.
    pub done: u32,
    pub of: u32,
    /// Found so far.
    pub bytes: u64,
    pub items: u32,
}

pub fn scan(g: &Ground) -> Scan {
    scan_with(g, &mut |_| {})
}

pub fn scan_with(g: &Ground, note: &mut dyn FnMut(Step)) -> Scan {
    let mut out = Scan::default();
    let mut bytes = 0;
    let mut projects_found: Option<Vec<PathBuf>> = None;
    let mut taken = HashSet::new();
    let rules: Vec<&Rule> = RULES.iter().filter(|r| !g.off.iter().any(|o| o == r.id)).collect();
    for (at, r) in rules.iter().enumerate() {
        if g.cancel.load(Ordering::Relaxed) {
            break;
        }
        note(Step { rule: r.id, done: at as u32, of: rules.len() as u32, bytes, items: out.found.len() as u32 });
        let mut paths = vec![];
        for f in r.find {
            match *f {
                Find::Inside(d) => match fs::read_dir(g.home.join(d)) {
                    Ok(all) => paths.extend(all.flatten().map(|e| e.path()).filter(|p| {
                        let name = p.file_name().map(|n| n.to_string_lossy().to_lowercase()).unwrap_or_default();
                        // Apple's own caches are macOS's business.
                        name != ".ds_store" && (d != "Library/Caches" || (!OWN_CACHES.contains(&name.as_str()) && !name.starts_with("com.apple.")))
                    })),
                    Err(e) if e.kind() == io::ErrorKind::PermissionDenied => out.closed.push(g.home.join(d)),
                    Err(_) => {}
                },
                Find::Whole(d) => {
                    let p = g.home.join(d);
                    if p.is_dir() {
                        paths.push(p);
                    }
                }
                Find::Files(d, kinds) => {
                    if let Ok(all) = fs::read_dir(g.home.join(d)) {
                        paths.extend(all.flatten().map(|e| e.path()).filter(|p| p.is_file() && p.extension().and_then(|e| e.to_str()).is_some_and(|e| kinds.contains(&e.to_lowercase().as_str()))));
                    }
                }
                Find::Built(folder, mark) => {
                    let all = projects_found.get_or_insert_with(|| projects(g.home));
                    paths.extend(all.iter().filter(|p| p.join(mark).is_file() && p.join(folder).is_dir() && days_old(p) >= r.days && !unsaved(p)).map(|p| p.join(folder)));
                }
                Find::Worktrees => paths.extend(g.worktrees.iter().filter(|p| spare(p)).cloned()),
                Find::Profiles(d, caches) => {
                    for profile in fs::read_dir(g.home.join(d)).into_iter().flatten().flatten().filter(|e| e.file_type().is_ok_and(|t| t.is_dir())) {
                        paths.extend(caches.iter().map(|c| profile.path().join(c)).filter(|p| p.is_dir()));
                    }
                }
            }
        }
        for path in paths {
            let age_counts = !matches!(r.find.first(), Some(Find::Built(..)));
            // Orbit's own files in the temporary folder stay.
            if r.id == "temp" && path.file_name().is_some_and(|n| n.to_string_lossy().to_lowercase().starts_with("orbit")) {
                continue;
            }
            if !guard::free(g.home, &path) || (age_counts && days_old(&path) < r.days) || !taken.insert(path.clone()) {
                continue;
            }
            let size = size(&path, g.cancel);
            if size == 0 {
                continue;
            }
            let name = match r.find.first() {
                Some(Find::Built(..)) => path.parent().and_then(|p| p.strip_prefix(g.home).ok()).map(|p| p.display().to_string()),
                // "Profile 1 · Cache": every profile has folders of the same names.
                Some(Find::Profiles(..)) => path.parent().and_then(Path::file_name).zip(path.file_name()).map(|(a, b)| format!("{} · {}", a.to_string_lossy(), b.to_string_lossy())),
                _ => path.file_name().map(|n| n.to_string_lossy().into_owned()),
            }
            .unwrap_or_default();
            let busy = r.closed.iter().copied().find(|c| g.running.iter().any(|x| x == c));
            out.found.push(Found { id: out.found.len() as u32, rule: r.id, group: r.group, risk: r.risk, action: r.action, name, path, size, ticked: r.ticked && busy.is_none(), busy });
            bytes += size;
            note(Step { rule: r.id, done: at as u32, of: rules.len() as u32, bytes, items: out.found.len() as u32 });
        }
    }
    out.found.sort_by_key(|f| std::cmp::Reverse(f.size));
    out
}

/// One thing that was done. Written before the next one starts, so a crash loses at most one.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Done {
    pub at: u64,
    pub path: PathBuf,
    pub size: u64,
    /// Where it is now, when it can come back.
    pub now: Option<PathBuf>,
}

#[derive(Serialize, Default, Debug)]
pub struct Outcome {
    /// Gone from the disk.
    pub freed: u64,
    /// In the Trash, still taking space until that is emptied.
    pub trashed: u64,
    pub done: u32,
    /// Path and why.
    pub failed: Vec<(PathBuf, String)>,
}

/// Moves a file or folder into the Trash under a free name.
pub fn trash(home: &Path, path: &Path) -> io::Result<PathBuf> {
    let bin = home.join(".Trash");
    fs::create_dir_all(&bin)?;
    let name = path.file_name().ok_or(io::ErrorKind::InvalidInput)?.to_string_lossy().into_owned();
    let mut to = bin.join(&name);
    let mut n = 1;
    while fs::symlink_metadata(&to).is_ok() {
        n += 1;
        if n > 10_000 {
            return Err(io::ErrorKind::AlreadyExists.into());
        }
        to = bin.join(format!("{name} {n}"));
    }
    fs::rename(path, &to)?;
    Ok(to)
}

/// Removes for good. Go keeps its modules read-only, so that is undone first.
fn remove(path: &Path) -> io::Result<()> {
    let m = fs::symlink_metadata(path)?;
    if !m.is_dir() {
        return fs::remove_file(path);
    }
    if fs::remove_dir_all(path).is_ok() {
        return Ok(());
    }
    let mut todo = vec![path.to_path_buf()];
    while let Some(d) = todo.pop() {
        let Ok(m) = fs::symlink_metadata(&d) else { continue };
        if !m.is_dir() {
            continue;
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mut p = m.permissions();
            p.set_mode(p.mode() | 0o700);
            let _ = fs::set_permissions(&d, p);
        }
        if let Ok(all) = fs::read_dir(&d) {
            todo.extend(all.flatten().map(|e| e.path()));
        }
    }
    fs::remove_dir_all(path)
}

/// One thing, checked again at the moment it goes.
pub fn take(g: &Ground, path: &Path, action: Action, size: u64) -> Result<Done, String> {
    if fs::symlink_metadata(path).is_err() {
        return Err("gone".into());
    }
    // What is in the Trash can only be removed, and only from there.
    if !guard::free(g.home, path) {
        return Err("kept".into());
    }
    let now_at = match action {
        // The Recycle Bin keeps its own names, so it is put back from there and not from here.
        #[cfg(windows)]
        Action::Trash => {
            crate::win::shell::recycle(path).map_err(code)?;
            None
        }
        #[cfg(not(windows))]
        Action::Trash => Some(trash(g.home, path).map_err(code)?),
        Action::Delete => {
            remove(path).map_err(code)?;
            None
        }
    };
    Ok(Done { at: now(), path: path.into(), size, now: now_at })
}

pub fn code(e: io::Error) -> String {
    match e.kind() {
        io::ErrorKind::PermissionDenied => "no_access",
        io::ErrorKind::NotFound => "gone",
        io::ErrorKind::CrossesDevices => "other_disk",
        _ => "not_moved",
    }
    .into()
}

/// Exactly what was picked from the last scan, one by one.
pub fn run(g: &Ground, scan: &Scan, picked: &[u32], log: &mut dyn FnMut(&Done)) -> Outcome {
    let mut out = Outcome::default();
    for f in scan.found.iter().filter(|f| picked.contains(&f.id)) {
        if g.cancel.load(Ordering::Relaxed) {
            break;
        }
        let rule = RULES.iter().find(|r| r.id == f.rule);
        let open = rule.is_some_and(|r| r.closed.iter().any(|c| g.running.iter().any(|x| x == c)));
        let done = if open {
            Err("open".into())
        } else if f.rule == "worktrees" {
            worktree(g, &f.path, f.size)
        } else if rule.is_some_and(|r| matches!(r.find.first(), Some(Find::Built(..)))) && f.path.parent().is_some_and(unsaved) {
            Err("changed".into())
        } else {
            take(g, &f.path, f.action, f.size)
        };
        match done {
            Ok(d) => {
                log(&d);
                out.done += 1;
                if f.action == Action::Trash && f.rule != "worktrees" { out.trashed += d.size } else { out.freed += d.size }
            }
            Err(e) => out.failed.push((f.path.clone(), e)),
        }
    }
    out
}

/// Git removes it, which refuses by itself when something changed since the scan.
fn worktree(g: &Ground, dir: &Path, size: u64) -> Result<Done, String> {
    if !guard::free(g.home, dir) || !spare(dir) {
        return Err("changed".into());
    }
    let main = git(dir, &["rev-parse", "--path-format=absolute", "--git-common-dir"]).ok_or("not_moved")?;
    let repo = Path::new(main.trim()).parent().ok_or("not_moved")?.to_path_buf();
    git(&repo, &["worktree", "remove", &dir.to_string_lossy()]).ok_or("not_moved")?;
    Ok(Done { at: now(), path: dir.into(), size, now: None })
}

/// Puts something from the Trash back, unless its place is taken.
pub fn restore(home: &Path, d: &Done) -> Result<(), String> {
    let from = d.now.as_ref().ok_or("gone")?;
    // Only from the Trash, whatever the history file says.
    if !from.starts_with(home.join(".Trash")) || !guard::free(home, from) {
        return Err("kept".into());
    }
    if fs::symlink_metadata(&d.path).is_ok() {
        return Err("taken".into());
    }
    if let Some(p) = d.path.parent() {
        fs::create_dir_all(p).map_err(code)?;
    }
    fs::rename(from, &d.path).map_err(code)
}

const HISTORY: usize = 500;

/// The log of what was done, newest last.
pub fn history(file: &Path) -> Vec<Done> {
    let all: Vec<Done> = fs::read_to_string(file).unwrap_or_default().lines().filter_map(|l| serde_json::from_str(l).ok()).collect();
    all[all.len().saturating_sub(HISTORY)..].to_vec()
}

pub fn write_history(file: &Path, d: &Done) {
    use io::Write;
    if let Some(dir) = file.parent() {
        let _ = fs::create_dir_all(dir);
    }
    if let Ok(mut f) = fs::OpenOptions::new().create(true).append(true).open(file)
        && let Ok(line) = serde_json::to_string(d)
    {
        let _ = writeln!(f, "{line}");
    }
}

pub fn forget(file: &Path, d: &Done) {
    let keep: String = history(file).iter().filter(|x| *x != d).filter_map(|x| serde_json::to_string(x).ok()).map(|l| l + "\n").collect();
    let _ = fs::write(file, keep);
}

#[cfg(test)]
pub mod tests {
    use super::*;

    pub fn temp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("orbit-care-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        crate::guard::plain(d.canonicalize().unwrap())
    }

    pub fn file(home: &Path, path: &str, size: usize) -> PathBuf {
        let p = home.join(path);
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(&p, vec![7; size]).unwrap();
        p
    }

    #[cfg(unix)]
    fn age(p: &Path, days: u64) {
        let t = SystemTime::now() - std::time::Duration::from_secs(days * 86_400 + 60);
        fs::File::open(p).unwrap().set_modified(t).unwrap();
    }

    #[cfg(unix)]
    fn ground<'a>(home: &'a Path, running: &'a [String], cancel: &'a AtomicBool) -> Ground<'a> {
        Ground { home, running, worktrees: &[], off: &[], cancel }
    }

    // The cleaner runs on a Mac only: Orbit Desktop refuses its commands elsewhere.
    #[cfg(unix)]
    #[test]
    fn scan_then_move_only_what_was_picked() {
        let h = temp("clean");
        file(&h, "Library/Caches/com.example/a", 5000);
        file(&h, "Library/Caches/GlazeClip/vault", 5000);
        file(&h, "Library/Caches/Google/Chrome/x", 9000);
        let old = file(&h, "Downloads/old.dmg", 4000);
        age(&old, 20);
        file(&h, "Downloads/new.dmg", 4000);
        file(&h, "Documents/keep.txt", 10);
        let (running, cancel) = (vec!["Google Chrome".to_string()], AtomicBool::new(false));
        let g = ground(&h, &running, &cancel);
        let s = scan(&g);
        let mut names: Vec<_> = s.found.iter().map(|f| (f.rule, f.name.as_str(), f.ticked, f.busy)).collect();
        names.sort();
        assert_eq!(names, [("caches", "com.example", true, None), ("chrome", "Chrome", false, Some("Google Chrome")), ("installers", "old.dmg", false, None)]);
        let mut log = vec![];
        let all: Vec<u32> = s.found.iter().map(|f| f.id).collect();
        let out = run(&g, &s, &all, &mut |d| log.push(d.clone()));
        assert_eq!((out.done, out.failed.iter().map(|f| f.1.as_str()).collect::<Vec<_>>()), (2, vec!["open"]));
        assert!(out.freed >= 5000 && out.trashed >= 4000);
        assert!(!h.join("Library/Caches/com.example").exists() && h.join("Library/Caches/GlazeClip/vault").exists() && h.join("Downloads/new.dmg").exists());
        let back = log.iter().find(|d| d.now.is_some()).unwrap();
        restore(&h, back).unwrap();
        assert!(old.exists());
        assert_eq!(restore(&h, back), Err("taken".into()));
        fs::remove_dir_all(h).unwrap();
    }

    #[test]
    fn a_forged_history_cannot_move_files_around() {
        let h = temp("forged");
        let secret = file(&h, ".ssh/id", 4);
        let d = Done { at: 0, path: h.join("x"), size: 0, now: Some(secret.clone()) };
        assert_eq!(restore(&h, &d), Err("kept".into()));
        assert!(secret.exists());
        fs::remove_dir_all(h).unwrap();
    }

    #[test]
    fn two_things_of_one_name_both_fit_in_the_trash() {
        let h = temp("trash");
        let a = trash(&h, &file(&h, "a/f", 1)).unwrap();
        let b = trash(&h, &file(&h, "b/f", 1)).unwrap();
        assert_eq!((a, b), (h.join(".Trash/f"), h.join(".Trash/f 2")));
        fs::remove_dir_all(h).unwrap();
    }

    #[cfg(unix)]
    fn repo(dir: &Path) {
        fs::create_dir_all(dir).unwrap();
        for a in [&["init", "-q", "-b", "main"][..], &["config", "user.email", "t@example.com"], &["config", "user.name", "t"], &["config", "commit.gpgsign", "false"]] {
            git(dir, a).unwrap();
        }
    }
    #[cfg(unix)]
    fn commit(dir: &Path) {
        git(dir, &["add", "-A"]).unwrap();
        git(dir, &["commit", "-qm", "x"]).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn built_folders_go_only_from_resting_and_saved_projects() {
        let h = temp("built");
        for p in ["Development/rest", "Development/busy", "Development/dirty"] {
            let p = h.join(p);
            repo(&p);
            file(&p, "package.json", 2);
            file(&p, ".gitignore", 0);
            fs::write(p.join(".gitignore"), "node_modules\n").unwrap();
            commit(&p);
            file(&p, "node_modules/x/i.js", 3000);
        }
        for p in ["Development/rest", "Development/dirty"] {
            let p = h.join(p);
            for f in ["package.json", ".gitignore"] {
                age(&p.join(f), 40);
            }
            age(&p, 40);
        }
        file(&h, "Development/dirty/notes.txt", 1);
        age(&h.join("Development/dirty/notes.txt"), 40);
        age(&h.join("Development/dirty"), 40);
        let cancel = AtomicBool::new(false);
        let s = scan(&ground(&h, &[], &cancel));
        assert_eq!(s.found.iter().map(|f| (f.rule, f.name.as_str())).collect::<Vec<_>>(), [("node_modules", "Development/rest")]);
        // Something changed between the scan and the click.
        file(&h, "Development/rest/new.txt", 1);
        let out = run(&ground(&h, &[], &cancel), &s, &[0], &mut |_| {});
        assert_eq!(out.failed[0].1, "changed");
        fs::remove_dir_all(h).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn a_worktree_goes_only_when_its_work_is_elsewhere_too() {
        let h = temp("tree");
        let main = h.join("Development/app");
        repo(&main);
        file(&main, "a", 3);
        commit(&main);
        let (done, own) = (h.join("wt/done"), h.join("wt/own"));
        git(&main, &["worktree", "add", "-q", "-b", "done", done.to_str().unwrap()]).unwrap();
        git(&main, &["worktree", "add", "-q", "-b", "own", own.to_str().unwrap()]).unwrap();
        file(&own, "b", 3);
        commit(&own);
        assert!(spare(&done) && !spare(&own) && !spare(&main));
        fs::write(main.join(".git/info/exclude"), ".env\n").unwrap();
        let env = file(&done, ".env", 3);
        assert!(!spare(&done), "an ignored .env keeps the worktree");
        fs::remove_file(env).unwrap();
        let cancel = AtomicBool::new(false);
        let trees = [done.clone(), own.clone()];
        let g = Ground { worktrees: &trees, ..ground(&h, &[], &cancel) };
        let s = scan(&g);
        let ids: Vec<u32> = s.found.iter().filter(|f| f.rule == "worktrees").map(|f| f.id).collect();
        assert_eq!(ids.len(), 1);
        assert_eq!(run(&g, &s, &ids, &mut |_| {}).done, 1);
        assert!(!done.exists() && own.exists() && main.join("a").exists());
        fs::remove_dir_all(h).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn read_only_folders_can_still_be_removed() {
        use std::os::unix::fs::PermissionsExt;
        let h = temp("ro");
        file(&h, "go/pkg/mod/m@1/f", 100);
        fs::set_permissions(h.join("go/pkg/mod/m@1"), fs::Permissions::from_mode(0o500)).unwrap();
        remove(&h.join("go/pkg/mod")).unwrap();
        assert!(!h.join("go/pkg/mod").exists());
        fs::remove_dir_all(h).unwrap();
    }
}
