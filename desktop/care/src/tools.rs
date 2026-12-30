//! Large files, doubles, the map of the disk, apps with what they left, and what starts by
//! itself. All of it only looks; taking away goes through `clean::take`.
use crate::{clean, guard};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    fs,
    io::Read,
    path::{Path, PathBuf},
    sync::atomic::{AtomicBool, Ordering},
    time::UNIX_EPOCH,
};

/// Not walked into when looking for the owner's own files.
const SKIP: [&str; 8] = ["library", "node_modules", "target", ".trash", "applications", "vendor", "appdata", "$recycle.bin"];
/// Enough for any home folder, and an end for a loop.
const MOST: usize = 2_000_000;

fn skip(name: &str) -> bool {
    let n = name.to_lowercase();
    n.starts_with('.') || SKIP.contains(&n.as_str()) || n.ends_with(".app") || n.ends_with("library") || n.starts_with("onedrive")
}

/// Every file of the owner under `root`, without links.
fn files(root: &Path, cancel: &AtomicBool, each: &mut dyn FnMut(PathBuf, &fs::Metadata)) {
    let mut todo = vec![root.to_path_buf()];
    let mut seen = 0;
    while let Some(dir) = todo.pop() {
        if cancel.load(Ordering::Relaxed) || seen > MOST {
            return;
        }
        let Ok(all) = fs::read_dir(&dir) else { continue };
        for e in all.flatten() {
            seen += 1;
            let Ok(m) = e.metadata() else { continue };
            if m.is_dir() {
                if !skip(&e.file_name().to_string_lossy()) {
                    todo.push(e.path());
                }
            } else if m.is_file() {
                each(e.path(), &m);
            }
        }
    }
}

#[derive(Serialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Video,
    Image,
    Audio,
    Archive,
    Document,
    Other,
}

pub fn kind(p: &Path) -> Kind {
    match p.extension().and_then(|e| e.to_str()).unwrap_or_default().to_lowercase().as_str() {
        "mp4" | "mov" | "mkv" | "avi" | "webm" | "m4v" => Kind::Video,
        "jpg" | "jpeg" | "png" | "heic" | "gif" | "raw" | "cr2" | "dng" | "psd" | "tif" | "tiff" => Kind::Image,
        "mp3" | "m4a" | "wav" | "flac" | "aiff" => Kind::Audio,
        "zip" | "dmg" | "pkg" | "msi" | "iso" | "gz" | "tar" | "7z" | "rar" | "xip" => Kind::Archive,
        "pdf" | "doc" | "docx" | "ppt" | "pptx" | "xls" | "xlsx" | "key" | "pages" => Kind::Document,
        _ => Kind::Other,
    }
}

#[derive(Serialize, Clone, Debug)]
pub struct File {
    pub path: PathBuf,
    pub size: u64,
    /// Seconds since 1970 of the last change and the last read.
    pub changed: u64,
    pub read: u64,
    pub kind: Kind,
}

fn seconds(t: std::io::Result<std::time::SystemTime>) -> u64 {
    t.ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_secs())
}

fn one(path: PathBuf, m: &fs::Metadata) -> File {
    File { size: m.len(), changed: seconds(m.modified()), read: seconds(m.accessed()), kind: kind(&path), path }
}

pub const LARGE: u64 = 100_000_000;

pub fn large(home: &Path, at_least: u64, cancel: &AtomicBool) -> Vec<File> {
    let mut out = vec![];
    files(home, cancel, &mut |p, m| {
        if m.len() >= at_least && guard::free(home, &p) {
            out.push(one(p, m));
        }
    });
    out.sort_by_key(|f| std::cmp::Reverse(f.size));
    out.truncate(500);
    out
}

fn hash(p: &Path, limit: u64, cancel: &AtomicBool) -> Option<[u8; 32]> {
    let mut f = fs::File::open(p).ok()?.take(limit);
    let mut h = Sha256::new();
    let mut buf = vec![0; 128 * 1024];
    loop {
        if cancel.load(Ordering::Relaxed) {
            return None;
        }
        match f.read(&mut buf).ok()? {
            0 => return Some(h.finalize().into()),
            n => h.update(&buf[..n]),
        }
    }
}

/// Files with the same content, biggest waste first. Same size, then same start, then all of it.
pub fn doubles(home: &Path, roots: &[PathBuf], at_least: u64, cancel: &AtomicBool) -> Vec<Vec<File>> {
    let mut by_size: HashMap<u64, Vec<File>> = HashMap::new();
    let mut seen = std::collections::HashSet::new();
    for root in roots {
        files(root, cancel, &mut |p, m| {
            if m.len() >= at_least.max(1) && guard::free(home, &p) && seen.insert(same_file(&p, m)) {
                by_size.entry(m.len()).or_default().push(one(p, m));
            }
        });
    }
    let split = |group: Vec<File>, limit: u64| {
        let mut by: HashMap<[u8; 32], Vec<File>> = HashMap::new();
        for f in group {
            if let Some(h) = hash(&f.path, limit, cancel) {
                by.entry(h).or_default().push(f);
            }
        }
        by.into_values().filter(|g| g.len() > 1).collect::<Vec<_>>()
    };
    let mut out: Vec<Vec<File>> = by_size.into_values().filter(|g| g.len() > 1).flat_map(|g| split(g, 64 * 1024)).flat_map(|g| split(g, u64::MAX)).collect();
    for g in &mut out {
        g.sort_by(|a, b| a.changed.cmp(&b.changed).then_with(|| a.path.cmp(&b.path)));
    }
    out.sort_by_key(|g| std::cmp::Reverse(g[0].size * (g.len() as u64 - 1)));
    out.truncate(200);
    out
}

#[cfg(unix)]
fn same_file(_: &Path, m: &fs::Metadata) -> (u64, u64, PathBuf) {
    use std::os::unix::fs::MetadataExt;
    (m.dev(), m.ino(), PathBuf::new())
}
#[cfg(not(unix))]
fn same_file(p: &Path, _: &fs::Metadata) -> (u64, u64, PathBuf) {
    (0, 0, p.into())
}

/// Which of the picked doubles may go: at least one of each group always stays.
pub fn spare_one(groups: &[Vec<File>], picked: &[PathBuf]) -> Vec<(PathBuf, u64)> {
    groups
        .iter()
        .flat_map(|g| {
            let chosen: Vec<_> = g.iter().filter(|f| picked.contains(&f.path)).collect();
            let keep = usize::from(chosen.len() == g.len());
            chosen.into_iter().skip(keep).map(|f| (f.path.clone(), f.size))
        })
        .collect()
}

#[derive(Serialize, Clone, Debug)]
pub struct Node {
    pub name: String,
    pub path: PathBuf,
    pub size: u64,
    pub folder: bool,
    /// Whether it may be moved to the Trash.
    pub free: bool,
}

/// One level of the map: what is in a folder and how much each takes.
pub fn map(home: &Path, dir: &Path, cancel: &AtomicBool) -> Result<Vec<Node>, String> {
    let dir = guard::plain(dir.canonicalize().map_err(clean::code)?);
    if !dir.starts_with(home) {
        return Err("kept".into());
    }
    let mut out: Vec<Node> = fs::read_dir(&dir)
        .map_err(clean::code)?
        .flatten()
        .map(|e| {
            let path = e.path();
            let folder = e.file_type().is_ok_and(|t| t.is_dir());
            Node { name: e.file_name().to_string_lossy().into_owned(), size: clean::size(&path, cancel), free: guard::free(home, &path), folder, path }
        })
        .filter(|n| n.size > 0)
        .collect();
    out.sort_by_key(|f| std::cmp::Reverse(f.size));
    Ok(out)
}

#[derive(Serialize, Clone, Debug)]
pub struct App {
    pub name: String,
    pub path: PathBuf,
    pub bundle: String,
    pub version: String,
    pub size: u64,
}

/// What an app says about itself, as JSON made by `plutil`.
pub fn read_plist(json: &[u8]) -> Option<(String, String)> {
    let v: serde_json::Value = serde_json::from_slice(json).ok()?;
    let id = v["CFBundleIdentifier"].as_str()?.to_string();
    Some((id, v["CFBundleShortVersionString"].as_str().unwrap_or_default().to_string()))
}

/// An identifier that is safe to build paths from.
pub fn sound_bundle(id: &str) -> bool {
    id.len() >= 5 && id.matches('.').count() >= 2 && !id.starts_with('.') && !id.ends_with('.') && !id.contains("..") && id.chars().all(|c| c.is_ascii_alphanumeric() || "-._".contains(c))
}

/// Apps of macOS itself and Orbit are not offered.
pub fn removable(bundle: &str) -> bool {
    let b = bundle.to_lowercase();
    !b.starts_with("com.apple.") && !b.starts_with("space.adityahimaone.")
}

/// What an app keeps outside itself. Only places named by its identifier, and its own name in
/// Application Support, so that another app's files are never taken along.
pub fn leftovers(home: &Path, app: &App, cancel: &AtomicBool) -> Vec<File> {
    if !sound_bundle(&app.bundle) || !removable(&app.bundle) {
        return vec![];
    }
    let b = &app.bundle;
    let mut at: Vec<PathBuf> = [
        format!("Application Support/{b}"),
        format!("Caches/{b}"),
        format!("Containers/{b}"),
        format!("Preferences/{b}.plist"),
        format!("Saved Application State/{b}.savedState"),
        format!("HTTPStorages/{b}"),
        format!("WebKit/{b}"),
        format!("Logs/{b}"),
        format!("LaunchAgents/{b}.plist"),
        format!("Application Scripts/{b}"),
    ]
    .iter()
    .map(|p| home.join("Library").join(p))
    .collect();
    let plain = !app.name.is_empty() && !app.name.contains(['/', '\\']) && app.name != "." && app.name != "..";
    if plain {
        at.push(home.join("Library/Application Support").join(&app.name));
        at.push(home.join("Library/Logs").join(&app.name));
    }
    at.into_iter().filter(|p| fs::symlink_metadata(p).is_ok() && guard::free(home, p)).map(|p| File { size: clean::size(&p, cancel), changed: 0, read: 0, kind: Kind::Other, path: p }).collect()
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Startup {
    pub label: String,
    pub path: PathBuf,
    /// Only the owner's own agents can be switched here. The others need an administrator.
    pub own: bool,
    pub on: bool,
    /// Orbit's own, which is not switched off here.
    pub kept: bool,
}

/// The agents and daemons that start by themselves. `off` are the labels that launchd has
/// switched off for this user.
pub fn startup(home: &Path, off: &[String]) -> Vec<Startup> {
    let places = [(home.join("Library/LaunchAgents"), true), (PathBuf::from("/Library/LaunchAgents"), false), (PathBuf::from("/Library/LaunchDaemons"), false)];
    let mut out: Vec<Startup> = places
        .iter()
        .flat_map(|(dir, own)| {
            fs::read_dir(dir).into_iter().flatten().flatten().filter_map(move |e| {
                let path = e.path();
                let label = path.file_name()?.to_str()?.strip_suffix(".plist")?.to_string();
                Some(Startup { on: !off.contains(&label), kept: label.starts_with("space.adityahimaone."), label, path, own: *own })
            })
        })
        .collect();
    out.sort_by(|a, b| b.own.cmp(&a.own).then_with(|| a.label.cmp(&b.label)));
    out
}

/// The switched off labels in what `launchctl print-disabled` says.
pub fn disabled(print: &str) -> Vec<String> {
    print
        .lines()
        .filter_map(|l| {
            let (label, state) = l.trim().split_once("=>")?;
            matches!(state.trim().trim_end_matches(','), "true" | "disabled").then(|| label.trim().trim_matches('"').to_string())
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::clean::tests::{file, temp};

    // Hard links are told apart on a Unix file system only, and these tools run on a Mac only.
    #[cfg(unix)]
    #[test]
    fn large_files_and_doubles() {
        let h = temp("tools");
        file(&h, "Movies/a.mp4", 3000);
        file(&h, "Documents/b.mp4", 3000);
        file(&h, "Documents/c.pdf", 2000);
        fs::write(h.join("Documents/d.pdf"), vec![8; 2000]).unwrap();
        file(&h, "Library/Caches/e.mp4", 3000);
        file(&h, "Documents/node_modules/f.mp4", 3000);
        fs::hard_link(h.join("Documents/c.pdf"), h.join("Documents/c2.pdf")).unwrap();
        let cancel = AtomicBool::new(false);
        let big = large(&h, 2500, &cancel);
        assert_eq!(big.len(), 2);
        assert_eq!(big[0].kind, Kind::Video);
        let d = doubles(&h, std::slice::from_ref(&h), 100, &cancel);
        assert_eq!(d.len(), 1);
        let all: Vec<PathBuf> = d[0].iter().map(|f| f.path.clone()).collect();
        assert_eq!(spare_one(&d, &all).len(), 1);
        assert_eq!(spare_one(&d, &all[1..]).len(), 1);
        assert!(spare_one(&d, &[h.join("Documents/c.pdf")]).is_empty());
        fs::remove_dir_all(h).unwrap();
    }

    #[test]
    fn the_map_stays_in_the_home_folder() {
        let h = temp("map");
        file(&h, "Documents/a", 9000);
        file(&h, "small", 10);
        let cancel = AtomicBool::new(false);
        let m = map(&h, &h, &cancel).unwrap();
        assert_eq!(m.iter().map(|n| (n.name.as_str(), n.folder, n.free)).collect::<Vec<_>>(), [("Documents", true, false), ("small", false, true)]);
        assert_eq!(map(&h, Path::new("/"), &cancel).unwrap_err(), "kept");
        fs::remove_dir_all(h).unwrap();
    }

    #[test]
    fn leftovers_are_only_what_carries_the_apps_name() {
        let h = temp("apps");
        file(&h, "Library/Caches/com.example.tool/x", 10);
        file(&h, "Library/Preferences/com.example.tool.plist", 10);
        file(&h, "Library/Application Support/Tool/x", 10);
        file(&h, "Library/Caches/com.example.other/x", 10);
        let cancel = AtomicBool::new(false);
        let app = App { name: "Tool".into(), path: "/Applications/Tool.app".into(), bundle: "com.example.tool".into(), version: "1".into(), size: 0 };
        assert_eq!(leftovers(&h, &app, &cancel).len(), 3);
        for bundle in ["", "..", "com..x", "a/b.c.d", "com.apple.mail"] {
            assert!(leftovers(&h, &App { bundle: bundle.into(), ..app.clone() }, &cancel).is_empty(), "{bundle}");
        }
        assert_eq!(read_plist(br#"{"CFBundleIdentifier":"a.b.c","CFBundleShortVersionString":"2"}"#), Some(("a.b.c".into(), "2".into())));
        fs::remove_dir_all(h).unwrap();
    }

    #[test]
    fn startup_items_say_whether_they_are_on() {
        let h = temp("startup");
        file(&h, "Library/LaunchAgents/com.x.a.plist", 1);
        let off = disabled("disabled services = {\n\t\"com.x.a\" => disabled\n\t\"com.x.b\" => enabled\n\t\"com.x.c\" => true\n}");
        assert_eq!(off, ["com.x.a", "com.x.c"]);
        let s = startup(&h, &off);
        assert_eq!((s[0].label.as_str(), s[0].own, s[0].on), ("com.x.a", true, false));
        fs::remove_dir_all(h).unwrap();
    }
}
