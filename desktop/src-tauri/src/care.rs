//! What the pages of the cleaner and the tools may ask for. A page never names a file that was
//! not in a list it got from here: every path that is acted on was offered before.
use crate::{
    core::Core,
    helper,
    machine::{Machine, lock},
    os, say,
    settings::DOUBLES,
};
use orbit_care::{
    clean::{self, Done, Ground, Outcome, Scan},
    guard,
    tools,
};
#[cfg(not(windows))]
use orbit_care::helper::Request;
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    process::Command,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
};
use tauri::{AppHandle, Emitter, Manager, State};

type Kept<'a> = State<'a, Arc<Core>>;
type Res<T = ()> = Result<T, String>;

#[derive(Default)]
pub struct Care {
    scan: Mutex<Option<Scan>>,
    /// What the last lists offered, with its size.
    offered: Mutex<HashMap<PathBuf, u64>>,
    doubles: Mutex<Vec<Vec<tools::File>>>,
    apps: Mutex<Vec<tools::App>>,
    startup: Mutex<Vec<tools::Startup>>,
    cancel: AtomicBool,
    busy: AtomicBool,
}

/// One long job at a time.
struct Job<'a>(&'a Care);
impl Drop for Job<'_> {
    fn drop(&mut self) {
        self.0.busy.store(false, Ordering::SeqCst);
    }
}

impl Care {
    fn job(&self) -> Res<Job<'_>> {
        self.busy.compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst).map_err(|_| "busy")?;
        self.cancel.store(false, Ordering::SeqCst);
        Ok(Job(self))
    }
    fn offer(&self, all: impl IntoIterator<Item = (PathBuf, u64)>) {
        lock(&self.offered).extend(all);
    }
    fn size_of(&self, p: &Path) -> Res<u64> {
        lock(&self.offered).get(p).copied().ok_or_else(|| "not_offered".into())
    }
    /// What the last scan found that is ticked.
    pub fn reclaimable(&self) -> Option<u64> {
        lock(&self.scan).as_ref().map(|s| s.found.iter().filter(|f| f.ticked).map(|f| f.size).sum())
    }
}

/// Every command here checks that its module is on.
fn may(core: &Core, module: &str) -> Res<PathBuf> {
    if !cfg!(any(target_os = "macos", windows)) {
        return Err("not_here".into());
    }
    if !core.state().settings.on(module) {
        return Err("module_off".into());
    }
    guard::home().ok_or_else(|| "not_found".into())
}

fn log_file(app: &AppHandle) -> Res<PathBuf> {
    app.path().app_config_dir().map(|d| d.join("cleaned.jsonl")).map_err(|_| "not_saved".into())
}

/// Folders of cards that no run works on now. Whether their work is saved is asked at the scan.
fn worktrees(core: &Core) -> Vec<PathBuf> {
    let working: Vec<String> = core.state().link["runs"].as_array().into_iter().flatten().filter_map(|r| r["card"].as_str().map(Into::into)).collect();
    // Without orbit-link nobody knows what runs, so nothing is offered.
    let Ok(trees) = core.local("trees", Value::Null) else { return vec![] };
    trees["trees"].as_array().into_iter().flatten().filter(|t| t["card"].as_str().is_some_and(|c| !working.iter().any(|w| w == c))).filter_map(|t| t["dir"].as_str().map(PathBuf::from)).collect()
}

/// What the page Mac shows besides the readings.
#[tauri::command(async)]
pub fn mac_about(core: Kept, machine: State<Machine>, processes: bool) -> Value {
    let mut v = machine.view();
    if processes && core.state().settings.on("monitor") {
        let top = machine.top();
        let mut by_cpu = top.clone();
        by_cpu.sort_by(|a, b| b.cpu.total_cmp(&a.cpu));
        v["memory"] = json!(top.into_iter().take(8).collect::<Vec<_>>());
        v["busy"] = json!(by_cpu.into_iter().take(8).collect::<Vec<_>>());
    }
    v["helper"] = helper::about();
    v["sensors"] = json!(machine.sensors().len());
    v
}

#[tauri::command(async)]
pub fn care_scan(app: AppHandle, core: Kept, care: State<Care>, machine: State<Machine>) -> Res<Value> {
    let home = may(&core, "care")?;
    let _job = care.job()?;
    let running = lock(&machine.processes).names();
    let trees = worktrees(&core);
    let ground = Ground { home: &home, running: &running, worktrees: &trees, off: &[], cancel: &care.cancel };
    let scan = clean::scan_with(&ground, &mut |step| {
        let _ = app.emit_to("main", "care-scan", step);
    });
    let v = serde_json::to_value(&scan).map_err(|_| "bad_answer")?;
    *lock(&care.scan) = Some(scan);
    Ok(v)
}

/// Moves what was picked in the last scan. The scan is used up, so nothing goes twice.
#[tauri::command(async)]
pub fn care_run(app: AppHandle, core: Kept, care: State<Care>, machine: State<Machine>, ids: Vec<u32>) -> Res<Outcome> {
    let home = may(&core, "care")?;
    let _job = care.job()?;
    let log = log_file(&app)?;
    let scan = lock(&care.scan).take().ok_or("scan_first")?;
    let running = lock(&machine.processes).names();
    let trees = worktrees(&core);
    let ground = Ground { home: &home, running: &running, worktrees: &trees, off: &[], cancel: &care.cancel };
    let (of, mut done, mut bytes) = (ids.len(), 0, 0);
    Ok(clean::run(&ground, &scan, &ids, &mut |d| {
        clean::write_history(&log, d);
        (done, bytes) = (done + 1, bytes + d.size);
        let _ = app.emit_to("main", "care-clean", json!({ "done": done, "of": of, "bytes": bytes, "name": d.path.file_name().map(|n| n.to_string_lossy()) }));
    }))
}

#[tauri::command]
pub fn care_cancel(care: State<Care>) {
    care.cancel.store(true, Ordering::SeqCst);
}

#[tauri::command(async)]
pub fn care_history(app: AppHandle, core: Kept) -> Res<Vec<Done>> {
    may(&core, "care")?;
    let mut all = clean::history(&log_file(&app)?);
    // What has left the Trash since cannot come back.
    for d in &mut all {
        if d.now.as_ref().is_some_and(|p| std::fs::symlink_metadata(p).is_err()) {
            d.now = None;
        }
    }
    all.reverse();
    Ok(all)
}

#[tauri::command(async)]
pub fn care_restore(app: AppHandle, core: Kept, now: PathBuf) -> Res {
    let home = may(&core, "care")?;
    let log = log_file(&app)?;
    let done = clean::history(&log).into_iter().rev().find(|d| d.now.as_deref() == Some(now.as_path())).ok_or("not_found")?;
    clean::restore(&home, &done)?;
    clean::forget(&log, &done);
    Ok(())
}

#[tauri::command(async)]
pub fn care_large(core: Kept, care: State<Care>) -> Res<Vec<tools::File>> {
    let home = may(&core, "care")?;
    let _job = care.job()?;
    let all = tools::large(&home, tools::LARGE, &care.cancel);
    care.offer(all.iter().map(|f| (f.path.clone(), f.size)));
    Ok(all)
}

#[tauri::command(async)]
pub fn care_doubles(core: Kept, care: State<Care>) -> Res<Vec<Vec<tools::File>>> {
    let home = may(&core, "care")?;
    let _job = care.job()?;
    // The folder of films has another name on Windows.
    let named = |f: &String| if cfg!(windows) && f == "Movies" { home.join("Videos") } else { home.join(f) };
    let roots: Vec<PathBuf> = core.state().settings.doubles_in.iter().filter(|f| DOUBLES.contains(&f.as_str())).map(named).collect();
    let all = tools::doubles(&home, &roots, 1_000_000, &care.cancel);
    lock(&care.doubles).clone_from(&all);
    Ok(all)
}

#[tauri::command(async)]
pub fn care_map(core: Kept, care: State<Care>, at: Option<PathBuf>) -> Res<Value> {
    let home = may(&core, "care")?;
    let dir = at.filter(|p| *p != home);
    // Only the home folder and what the map itself has shown.
    if let Some(d) = &dir {
        care.size_of(d)?;
    }
    let _job = care.job()?;
    let dir = dir.unwrap_or_else(|| home.clone());
    let nodes = tools::map(&home, &dir, &care.cancel)?;
    care.offer(nodes.iter().map(|n| (n.path.clone(), n.size)));
    Ok(json!({ "at": dir, "home": home, "nodes": nodes }))
}

/// Moves files that a list showed to the Trash. Of doubles, one of each always stays.
#[tauri::command(async)]
pub fn care_trash(app: AppHandle, core: Kept, care: State<Care>, paths: Vec<PathBuf>, doubles: bool) -> Res<Outcome> {
    let home = may(&core, "care")?;
    let _job = care.job()?;
    let log = log_file(&app)?;
    let picked: Vec<(PathBuf, u64)> = if doubles { tools::spare_one(&lock(&care.doubles), &paths) } else { paths.iter().map(|p| care.size_of(p).map(|s| (p.clone(), s))).collect::<Res<_>>()? };
    let ground = Ground { home: &home, running: &[], worktrees: &[], off: &[], cancel: &care.cancel };
    let mut out = Outcome::default();
    for (path, size) in picked {
        match clean::take(&ground, &path, clean::Action::Trash, size) {
            Ok(d) => {
                clean::write_history(&log, &d);
                out.done += 1;
                out.trashed += d.size;
                lock(&care.offered).remove(&path);
                for g in lock(&care.doubles).iter_mut() {
                    g.retain(|f| f.path != path);
                }
            }
            Err(e) => out.failed.push((path, e)),
        }
    }
    Ok(out)
}

/// Shows something in Finder or Explorer.
#[tauri::command(async)]
pub fn care_reveal(core: Kept, care: State<Care>, path: PathBuf) -> Res {
    may(&core, "care")?;
    let in_scan = lock(&care.scan).as_ref().is_some_and(|s| s.found.iter().any(|f| f.path == path));
    if !in_scan && care.size_of(&path).is_err() && !lock(&care.doubles).iter().flatten().any(|f| f.path == path) {
        return Err("not_offered".into());
    }
    reveal(&path)
}

#[cfg(not(windows))]
fn reveal(path: &Path) -> Res {
    Command::new("/usr/bin/open").arg("-R").arg(path).status().map(drop).map_err(|_| "not_opened".into())
}
#[cfg(windows)]
fn reveal(path: &Path) -> Res {
    use std::os::windows::process::CommandExt;
    // Explorer reads its own command line, so the path is quoted here. A name can not hold a quote.
    Command::new("explorer.exe").raw_arg(format!("/select,\"{}\"", path.display())).spawn().map(drop).map_err(|_| "not_opened".into())
}

#[cfg(windows)]
fn installed(_: &Path, _: &AtomicBool) -> Vec<tools::App> {
    orbit_care::win::apps::list()
}

#[cfg(not(windows))]
fn installed(home: &Path, cancel: &AtomicBool) -> Vec<tools::App> {
    let mut all: Vec<tools::App> = [PathBuf::from("/Applications"), home.join("Applications")]
        .iter()
        .flat_map(|d| std::fs::read_dir(d).into_iter().flatten().flatten())
        .map(|e| e.path())
        .filter(|p| p.extension().is_some_and(|e| e == "app"))
        .filter_map(|p| about_app(&p, cancel))
        .collect();
    all.sort_by_key(|a| std::cmp::Reverse(a.size));
    all
}

#[cfg(not(windows))]
fn about_app(path: &Path, cancel: &AtomicBool) -> Option<tools::App> {
    let out = Command::new("/usr/bin/plutil").args(["-convert", "json", "-o", "-"]).arg(path.join("Contents/Info.plist")).output().ok()?;
    let (bundle, version) = tools::read_plist(&out.stdout)?;
    tools::removable(&bundle).then(|| tools::App {
        name: path.file_stem().unwrap_or_default().to_string_lossy().into_owned(),
        path: path.into(),
        bundle,
        version,
        size: orbit_care::clean::size(path, cancel),
    })
}

#[tauri::command(async)]
pub fn care_apps(core: Kept, care: State<Care>) -> Res<Vec<tools::App>> {
    let home = may(&core, "care")?;
    let _job = care.job()?;
    let all = installed(&home, &care.cancel);
    lock(&care.apps).clone_from(&all);
    Ok(all)
}

#[tauri::command(async)]
pub fn care_leftovers(core: Kept, care: State<Care>, path: PathBuf) -> Res<Vec<tools::File>> {
    let home = may(&core, "care")?;
    let app = lock(&care.apps).iter().find(|a| a.path == path).cloned().ok_or("not_offered")?;
    let _job = care.job()?;
    let all = tools::leftovers(&home, &app, &care.cancel);
    care.offer(all.iter().map(|f| (f.path.clone(), f.size)).chain([(app.path.clone(), app.size)]));
    Ok(all)
}

/// The app and what was picked of what it left, all to the Trash.
#[tauri::command(async)]
pub fn care_uninstall(app: AppHandle, core: Kept, care: State<Care>, machine: State<Machine>, path: PathBuf, also: Vec<PathBuf>) -> Res<Outcome> {
    may(&core, "care")?;
    let it = lock(&care.apps).iter().find(|a| a.path == path).cloned().ok_or("not_offered")?;
    // On Windows the program's own uninstaller does it, and asks what it needs to.
    #[cfg(windows)]
    {
        let _ = (app, machine, also);
        orbit_care::win::apps::uninstall(&it).map(|()| Outcome::default())
    }
    #[cfg(not(windows))]
    if lock(&machine.processes).names().contains(&it.name) {
        Err("open".into())
    } else {
        let mut paths = vec![path];
        paths.extend(also);
        care_trash(app, core, care, paths, false)
    }
}

/// What launchd has switched off for this user.
#[cfg(not(windows))]
fn disabled(uid: u32) -> Vec<String> {
    let out = Command::new("/bin/launchctl").arg("print-disabled").arg(format!("gui/{uid}")).output();
    out.map(|o| tools::disabled(&String::from_utf8_lossy(&o.stdout))).unwrap_or_default()
}

#[cfg(unix)]
fn uid(home: &Path) -> Res<u32> {
    use std::os::unix::fs::MetadataExt;
    std::fs::metadata(home).map(|m| m.uid()).map_err(|_| "not_found".into())
}
#[tauri::command(async)]
pub fn care_startup(core: Kept, care: State<Care>) -> Res<Vec<tools::Startup>> {
    let home = may(&core, "care")?;
    let all = startup(&home)?;
    lock(&care.startup).clone_from(&all);
    Ok(all)
}

/// Only the owner's own agents. The file stays, so it can be switched on again.
#[tauri::command(async)]
pub fn care_startup_set(core: Kept, care: State<Care>, label: String, on: bool) -> Res {
    let home = may(&core, "care")?;
    let item = lock(&care.startup).iter().find(|s| s.label == label && s.own).cloned().ok_or("not_offered")?;
    // Switching Orbit's own connection off here would be a surprise.
    if item.kept {
        return Err("kept".into());
    }
    switch(&home, &item, on)
}

#[cfg(windows)]
fn startup(_: &Path) -> Res<Vec<tools::Startup>> {
    Ok(orbit_care::win::apps::startup())
}
#[cfg(windows)]
fn switch(_: &Path, item: &tools::Startup, on: bool) -> Res {
    orbit_care::win::apps::set_startup(item, on)
}

#[cfg(not(windows))]
fn startup(home: &Path) -> Res<Vec<tools::Startup>> {
    Ok(tools::startup(home, &disabled(uid(home)?)))
}

#[cfg(not(windows))]
fn switch(home: &Path, item: &tools::Startup, on: bool) -> Res {
    let label = &item.label;
    let domain = format!("gui/{}", uid(home)?);
    let run = |args: &[&str]| Command::new("/bin/launchctl").args(args).status().is_ok_and(|s| s.success());
    let target = format!("{domain}/{label}");
    if on {
        if !run(&["enable", &target]) {
            return Err("refused".into());
        }
        // It may be loaded already, so this may say no.
        run(&["bootstrap", &domain, &item.path.to_string_lossy()]);
    } else {
        if !run(&["disable", &target]) {
            return Err("refused".into());
        }
        run(&["bootout", &target]);
    }
    Ok(())
}

#[cfg(not(windows))]
fn found(names: &[&str]) -> Option<&'static str> {
    const PLACES: [&str; 6] =
        ["/opt/homebrew/bin/brew", "/usr/local/bin/brew", "/usr/local/bin/docker", "/opt/homebrew/bin/docker", "/Applications/Docker.app/Contents/Resources/bin/docker", "/usr/local/bin/orb"];
    PLACES.iter().copied().find(|p| names.iter().any(|n| p.ends_with(&format!("/{n}"))) && Path::new(p).exists())
}

#[cfg(not(windows))]
const LSREGISTER: &str = "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister";

#[cfg(not(windows))]
fn tool(op: &str) -> Res<String> {
    match op {
        "purge" => helper::ask(&Request::Purge).map(|_| String::new()),
        "dns" => helper::ask(&Request::FlushDns).map(|_| String::new()),
        "spotlight" => helper::ask(&Request::Reindex).map(|_| String::new()),
        "brew" => run(found(&["brew"]).ok_or("not_found")?, &["cleanup", "--prune=all"]),
        "docker" => run(found(&["docker"]).ok_or("not_found")?, &["builder", "prune", "-f"]),
        "openwith" => run(LSREGISTER, &["-kill", "-r", "-domain", "local", "-domain", "user"]),
        _ => Err("bad_request".into()),
    }
}

#[cfg(windows)]
fn tool(op: &str) -> Res<String> {
    match op {
        "dns" => run(r"C:\Windows\System32\ipconfig.exe", &["/flushdns"]),
        "recycle" => {
            orbit_care::win::shell::empty_bin();
            Ok(String::new())
        }
        "docker" => {
            let docker = Path::new(r"C:\Program Files\Docker\Docker\resources\bin\docker.exe");
            if docker.is_file() { run(&docker.to_string_lossy(), &["builder", "prune", "-f"]) } else { Err("not_found".into()) }
        }
        _ => Err("bad_request".into()),
    }
}

/// The last lines of what a fixed command says.
fn run(program: &str, args: &[&str]) -> Res<String> {
    let out = os::command(program).args(args).env("HOMEBREW_NO_AUTO_UPDATE", "1").output().map_err(|_| "not_started")?;
    let text = String::from_utf8_lossy(&out.stdout);
    let last: Vec<&str> = text.lines().filter(|l| !l.trim().is_empty()).rev().take(3).collect();
    if out.status.success() { Ok(last.into_iter().rev().collect::<Vec<_>>().join("\n")) } else { Err("refused".to_string()) }
}

/// The buttons of the toolkit. Each is one fixed command.
#[tauri::command(async)]
pub fn care_tool(core: Kept, care: State<Care>, op: String) -> Res<String> {
    may(&core, "care")?;
    let _job = care.job()?;
    tool(&op)
}

/// Apple's own test, which takes about fifteen seconds and uses data.
#[tauri::command(async)]
pub fn care_speed(core: Kept, care: State<Care>) -> Res<Value> {
    may(&core, "monitor")?;
    let _job = care.job()?;
    let out = Command::new("/usr/bin/networkQuality").arg("-c").output().map_err(|_| "not_started")?;
    speed(&out.stdout).ok_or_else(|| "no_answer".into())
}

fn speed(out: &[u8]) -> Option<Value> {
    let v: Value = serde_json::from_slice(out).ok()?;
    let mbps = |k: &str| v[k].as_f64().map(|b| b / 1e6);
    Some(json!({ "down": mbps("dl_throughput")?, "up": mbps("ul_throughput")?, "responsiveness": v["responsiveness"].as_f64() }))
}

/// "name.pid,in,out," lines of `nettop` into the apps that used most.
fn traffic(out: &str) -> Vec<(String, u64, u64)> {
    let mut by: HashMap<String, (u64, u64)> = HashMap::new();
    for line in out.lines() {
        let mut f = line.split(',');
        let (Some(name), Some(i), Some(o)) = (f.next(), f.next(), f.next()) else { continue };
        let (Ok(i), Ok(o)) = (i.parse::<u64>(), o.parse::<u64>()) else { continue };
        let name = name.rsplit_once('.').map_or(name, |x| x.0);
        let e = by.entry(name.into()).or_default();
        *e = (e.0 + i, e.1 + o);
    }
    let mut all: Vec<_> = by.into_iter().filter(|x| x.1 != (0, 0)).map(|(n, (i, o))| (n, i, o)).collect();
    all.sort_by_key(|x| std::cmp::Reverse(x.1 + x.2));
    all.truncate(8);
    all
}

/// Who has used the network most since each program started.
#[tauri::command(async)]
pub fn care_traffic(core: Kept) -> Res<Vec<(String, u64, u64)>> {
    may(&core, "monitor")?;
    let out = Command::new("/usr/bin/nettop").args(["-P", "-L", "1", "-x", "-J", "bytes_in,bytes_out"]).output().map_err(|_| "not_started")?;
    Ok(traffic(&String::from_utf8_lossy(&out.stdout)))
}

/// Asks an app to quit, as its own menu would. Unsaved work makes it ask.
#[tauri::command(async)]
pub fn care_quit(core: Kept, machine: State<Machine>, name: String) -> Res {
    may(&core, "monitor")?;
    let apps: Vec<String> = machine.top().into_iter().filter_map(|p| p.app).collect();
    // Only an app from the list, and not the one that would end Orbit.
    if !apps.contains(&name) || name == "Orbit" || name == "Finder" || name.contains(['"', '\\']) {
        return Err("not_offered".into());
    }
    quit(&name)
}

#[cfg(windows)]
pub fn quit(name: &str) -> Res {
    if orbit_care::win::read::close(name) { Ok(()) } else { Err("refused".into()) }
}

#[cfg(not(windows))]
pub fn quit(name: &str) -> Res {
    let out = Command::new("/usr/bin/osascript").arg("-e").arg(format!("tell application \"{name}\" to quit")).status();
    if out.is_ok_and(|s| s.success()) { Ok(()) } else { Err("refused".into()) }
}

/// Opens the page of System Settings for Full Disk Access.
#[tauri::command(async)]
pub fn care_access(core: Kept) -> Res {
    // The cleaner reads folders with it, the notifications whether a Focus is on.
    may(&core, "care").or_else(|_| may(&core, "notify"))?;
    os::settings_page("x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles")
}

#[tauri::command(async)]
pub fn helper_install(core: Kept, machine: State<Machine>, asking: State<crate::commands::Asking>) -> Res {
    let module = if core.state().settings.on("fans") { "fans" } else { "care" };
    may(&core, module)?;
    let lang = core.state().settings.lang;
    // The password dialog takes the focus: the dropdown stays open meanwhile.
    asking.0.store(true, Ordering::Relaxed);
    let done = helper::install(&say!(lang, "Orbit installs its helper for the fan and the maintenance tools.", "Orbit memasang pembantunya untuk kipas dan alat perawatan."));
    asking.0.store(false, Ordering::Relaxed);
    std::thread::sleep(std::time::Duration::from_secs(1));
    machine.kick();
    done
}

#[tauri::command(async)]
pub fn helper_remove(core: Kept, asking: State<crate::commands::Asking>) -> Res {
    let lang = core.state().settings.lang;
    asking.0.store(true, Ordering::Relaxed);
    let done = helper::remove(&say!(lang, "Orbit removes its helper.", "Orbit menghapus pembantunya."));
    asking.0.store(false, Ordering::Relaxed);
    done
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_what_was_offered_can_be_acted_on() {
        let c = Care::default();
        assert_eq!(c.size_of(Path::new("/etc/passwd")), Err("not_offered".into()));
        c.offer([(PathBuf::from("/a"), 3)]);
        assert_eq!(c.size_of(Path::new("/a")), Ok(3));
        let first = c.job().unwrap();
        assert!(c.job().is_err());
        drop(first);
        assert!(c.job().is_ok());
    }

    #[test]
    fn reads_what_the_tools_of_macos_say() {
        let out = ",bytes_in,bytes_out,\nSafari.12,100,5,\nSafari.99,1,0,\nidle.3,0,0,\ngarbage\n";
        assert_eq!(traffic(out), [("Safari".to_string(), 101, 5)]);
        let v = speed(br#"{"dl_throughput":2000000,"ul_throughput":1000000,"responsiveness":900}"#).unwrap();
        assert_eq!((v["down"].as_f64(), v["up"].as_f64()), (Some(2.0), Some(1.0)));
        assert!(speed(b"no").is_none());
    }
}
