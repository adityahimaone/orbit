use super::Program;
use std::path::Path;

pub fn idle() -> u64 {
    0
}
pub fn battery() -> Option<(u8, bool)> {
    None
}
pub fn unlock(_why: &str, _window: Option<isize>) -> Result<(), String> {
    if cfg!(debug_assertions) { Ok(()) } else { Err("no_unlock".into()) }
}
pub fn editors() -> Vec<Program> {
    vec![]
}
pub fn terminals() -> Vec<Program> {
    vec![]
}
pub fn open(_program: Option<&str>, _dir: &Path) -> Result<(), String> {
    Err("not_here".into())
}
pub fn start_link() -> Result<(), String> {
    Err("not_installed".into())
}
#[derive(Default)]
pub struct Awake;
impl Awake {
    pub fn set(&mut self, _on: bool) {}
}
pub const CURL: &str = "curl";
pub const INSTALLER: &str = ".AppImage";
pub fn command(program: impl AsRef<std::ffi::OsStr>) -> std::process::Command {
    std::process::Command::new(program)
}
pub fn replace(_file: &Path, _version: &str) -> Result<(), String> {
    Err("not_here".into())
}
pub fn tailscale() -> Option<std::path::PathBuf> {
    None
}
pub fn selection() -> Option<String> {
    None
}
pub fn may_select(_ask: bool) -> bool {
    false
}
pub fn link_file() -> Option<std::path::PathBuf> {
    None
}
pub fn link_installed() -> bool {
    false
}
#[cfg(not(test))]
pub fn seal(_plain: &[u8]) -> Option<Vec<u8>> {
    None
}
#[cfg(not(test))]
pub fn unseal(_sealed: &[u8]) -> Option<Vec<u8>> {
    None
}
#[cfg(test)]
pub fn seal(plain: &[u8]) -> Option<Vec<u8>> {
    crate::vault::sealed::seal(&[7; 32], plain)
}
#[cfg(test)]
pub fn unseal(sealed: &[u8]) -> Option<Vec<u8>> {
    crate::vault::sealed::unseal(&[7; 32], sealed)
}
pub mod notify {
    use crate::modules::Note;
    pub fn ready(_app: &tauri::AppHandle, _on: bool) {}
    pub fn post(_app: &tauri::AppHandle, _note: Note, _sound: bool) -> Result<(), String> {
        Ok(())
    }
    pub fn failed() -> Vec<(String, String)> {
        vec![]
    }
    pub fn permission() -> &'static str {
        "unknown"
    }
    pub fn clear(_ids: &[String]) {}
}

pub fn chime(_app: &tauri::AppHandle) {}

pub fn settings_page(_url: &str) -> Result<(), String> {
    Err("not_here".into())
}
