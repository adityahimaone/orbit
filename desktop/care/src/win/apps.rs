//! The installed programs and what starts at sign in, both as Windows lists them in its registry.
//! A program is removed by its own uninstaller.
use crate::tools::{App, Startup};
use std::path::PathBuf;
use windows::{
    Win32::{
        System::Registry::{
            HKEY, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_READ, KEY_SET_VALUE, REG_BINARY, REG_DWORD, REG_EXPAND_SZ, REG_OPTION_NON_VOLATILE, REG_SZ, REG_VALUE_TYPE, RegCloseKey,
            RegCreateKeyExW, RegEnumKeyExW, RegEnumValueW, RegOpenKeyExW, RegQueryValueExW, RegSetValueExW,
        },
        UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL},
    },
    core::{PCWSTR, PWSTR},
};

struct Key(HKEY);
impl Drop for Key {
    fn drop(&mut self) {
        let _ = unsafe { RegCloseKey(self.0) };
    }
}

fn open(hive: HKEY, path: &str) -> Option<Key> {
    let path = super::wide(path);
    let mut key = HKEY::default();
    unsafe { RegOpenKeyExW(hive, PCWSTR(path.as_ptr()), Some(0), KEY_READ, &mut key) }.is_ok().then_some(Key(key))
}

impl Key {
    fn raw(&self, name: &str) -> Option<(REG_VALUE_TYPE, Vec<u8>)> {
        let name = super::wide(name);
        let (mut kind, mut len) = (REG_VALUE_TYPE::default(), 0u32);
        unsafe { RegQueryValueExW(self.0, PCWSTR(name.as_ptr()), None, Some(&mut kind), None, Some(&mut len)) }.ok().ok()?;
        let mut data = vec![0u8; len as usize];
        unsafe { RegQueryValueExW(self.0, PCWSTR(name.as_ptr()), None, Some(&mut kind), Some(data.as_mut_ptr()), Some(&mut len)) }.ok().ok()?;
        data.truncate(len as usize);
        Some((kind, data))
    }
    fn text(&self, name: &str) -> Option<String> {
        let (kind, data) = self.raw(name)?;
        if kind != REG_SZ && kind != REG_EXPAND_SZ {
            return None;
        }
        let wide: Vec<u16> = data.as_chunks::<2>().0.iter().map(|b| u16::from_le_bytes(*b)).take_while(|&c| c != 0).collect();
        Some(String::from_utf16_lossy(&wide)).filter(|t| !t.is_empty())
    }
    fn number(&self, name: &str) -> Option<u32> {
        let (kind, data) = self.raw(name)?;
        (kind == REG_DWORD).then(|| data.first_chunk::<4>().map(|b| u32::from_le_bytes(*b))).flatten()
    }
    fn keys(&self) -> Vec<String> {
        let mut all = vec![];
        for i in 0.. {
            let mut name = [0u16; 256];
            let mut len = name.len() as u32;
            if unsafe { RegEnumKeyExW(self.0, i, Some(PWSTR(name.as_mut_ptr())), &mut len, None, None, None, None) }.is_err() {
                break;
            }
            all.push(String::from_utf16_lossy(&name[..len as usize]));
        }
        all
    }
    fn values(&self) -> Vec<String> {
        let mut all = vec![];
        for i in 0.. {
            let mut name = [0u16; 1024];
            let mut len = name.len() as u32;
            if unsafe { RegEnumValueW(self.0, i, Some(PWSTR(name.as_mut_ptr())), &mut len, None, None, None, None) }.is_err() {
                break;
            }
            all.push(String::from_utf16_lossy(&name[..len as usize]));
        }
        all
    }
}

const UNINSTALL: &str = r"Software\Microsoft\Windows\CurrentVersion\Uninstall";
const PLACES: [(&str, HKEY, &str); 3] = [
    ("HKLM", HKEY_LOCAL_MACHINE, UNINSTALL),
    ("HKLM32", HKEY_LOCAL_MACHINE, r"Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall"),
    ("HKCU", HKEY_CURRENT_USER, UNINSTALL),
];

/// Programs that have their own uninstaller. Parts of Windows, updates and Orbit are not listed.
pub fn list() -> Vec<App> {
    let mut all: Vec<App> = vec![];
    for (place, hive, path) in PLACES {
        let Some(root) = open(hive, path) else { continue };
        for id in root.keys() {
            let Some(k) = open(hive, &format!(r"{path}\{id}")) else { continue };
            let Some(name) = k.text("DisplayName") else { continue };
            if k.number("SystemComponent") == Some(1) || k.text("UninstallString").is_none() || k.text("ParentKeyName").is_some() || name.starts_with("Orbit") {
                continue;
            }
            let version = k.text("DisplayVersion").unwrap_or_default();
            // The same program can stand in two places.
            if all.iter().any(|a| a.name == name && a.version == version) {
                continue;
            }
            let size = k.number("EstimatedSize").map_or(0, |kb| u64::from(kb) * 1024);
            all.push(App { path: PathBuf::from(format!(r"{place}\{id}")), bundle: id, name, version, size });
        }
    }
    all.sort_by(|a, b| b.size.cmp(&a.size).then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase())));
    all
}

/// The program and what follows it in a command line of the registry.
pub fn split(command: &str) -> Option<(String, String)> {
    let c = command.trim();
    if let Some(rest) = c.strip_prefix('"') {
        let (program, args) = rest.split_once('"')?;
        return Some((program.into(), args.trim().into()));
    }
    // A path with spaces and no quotes ends where its ".exe" does.
    let end = c.to_ascii_lowercase().find(".exe").map(|i| i + 4).or_else(|| c.find(' ')).unwrap_or(c.len());
    (end > 0).then(|| (c[..end].into(), c[end..].trim().into()))
}

/// Starts the program's own uninstaller, which asks the owner itself.
pub fn uninstall(app: &App) -> Result<(), String> {
    let (place, id) = app.path.to_str().and_then(|p| p.split_once('\\')).ok_or("gone")?;
    let (_, hive, path) = PLACES.into_iter().find(|p| p.0 == place).ok_or("gone")?;
    let command = open(hive, &format!(r"{path}\{id}")).and_then(|k| k.text("UninstallString")).ok_or("gone")?;
    let (program, mut args) = split(&command).ok_or("not_started")?;
    // "/I" would open the window that changes a program.
    if program.to_ascii_lowercase().ends_with("msiexec.exe") {
        args = args.replacen("/I{", "/X{", 1);
    }
    let (program, args) = (super::wide(program), super::wide(args));
    let done = unsafe { ShellExecuteW(None, PCWSTR::null(), PCWSTR(program.as_ptr()), PCWSTR(args.as_ptr()), PCWSTR::null(), SW_SHOWNORMAL) };
    // Above 32 means that it started.
    if done.0 as usize > 32 { Ok(()) } else { Err("not_started".into()) }
}

const RUN: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
const APPROVED: &str = r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved";

fn folder() -> Option<PathBuf> {
    std::env::var_os("APPDATA").map(|d| PathBuf::from(d).join(r"Microsoft\Windows\Start Menu\Programs\Startup"))
}

/// Task Manager writes an odd first byte for what it switched off.
fn on(hive: HKEY, kind: &str, name: &str) -> bool {
    open(hive, &format!(r"{APPROVED}\{kind}")).and_then(|k| k.raw(name)).is_none_or(|(_, b)| b.first().is_none_or(|x| x % 2 == 0))
}

fn item(label: String, path: String, own: bool, on: bool) -> Startup {
    let kept = label.to_lowercase().starts_with("orbit");
    Startup { label, path: path.into(), own, on, kept }
}

/// What starts when the owner signs in. Only their own entries can be switched here.
pub fn startup() -> Vec<Startup> {
    let mut out = vec![];
    for (hive, name, own) in [(HKEY_CURRENT_USER, "HKCU", true), (HKEY_LOCAL_MACHINE, "HKLM", false)] {
        for value in open(hive, RUN).map(|k| k.values()).unwrap_or_default() {
            if !value.is_empty() {
                out.push(item(value.clone(), format!(r"{name}\{RUN}"), own, on(hive, "Run", &value)));
            }
        }
    }
    for e in folder().and_then(|d| std::fs::read_dir(d).ok()).into_iter().flatten().flatten() {
        let file = e.file_name().to_string_lossy().into_owned();
        if !file.eq_ignore_ascii_case("desktop.ini") {
            out.push(item(file.clone(), e.path().to_string_lossy().into_owned(), true, on(HKEY_CURRENT_USER, "StartupFolder", &file)));
        }
    }
    out.sort_by(|a, b| b.own.cmp(&a.own).then_with(|| a.label.to_lowercase().cmp(&b.label.to_lowercase())));
    out
}

/// Switches it as Task Manager does. The entry itself stays.
pub fn set_startup(item: &Startup, to: bool) -> Result<(), String> {
    if !item.own || item.kept {
        return Err("kept".into());
    }
    let kind = if item.path.to_string_lossy().starts_with("HKCU") { "Run" } else { "StartupFolder" };
    let path = super::wide(format!(r"{APPROVED}\{kind}"));
    let mut key = HKEY::default();
    unsafe { RegCreateKeyExW(HKEY_CURRENT_USER, PCWSTR(path.as_ptr()), Some(0), PCWSTR::null(), REG_OPTION_NON_VOLATILE, KEY_SET_VALUE, None, &mut key, None) }.ok().map_err(|_| "refused")?;
    let key = Key(key);
    let name = super::wide(&item.label);
    let mut data = [0u8; 12];
    data[0] = if to { 2 } else { 3 };
    unsafe { RegSetValueExW(key.0, PCWSTR(name.as_ptr()), Some(0), REG_BINARY, Some(&data)) }.ok().map_err(|_| "refused".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn command_lines_of_uninstallers() {
        let s = |c| split(c).map(|(a, b)| format!("{a}|{b}"));
        assert_eq!(s(r#""C:\Program Files\A\un.exe" /x"#).unwrap(), r"C:\Program Files\A\un.exe|/x");
        assert_eq!(s(r"C:\Program Files\B\Uninstall.EXE /S").unwrap(), r"C:\Program Files\B\Uninstall.EXE|/S");
        assert_eq!(s("MsiExec.exe /I{1234}").unwrap(), "MsiExec.exe|/I{1234}");
    }

    #[test]
    fn windows_lists_its_programs() {
        let all = list();
        assert!(!all.is_empty() && all.iter().all(|a| !a.name.is_empty()));
        let _ = startup();
    }
}
