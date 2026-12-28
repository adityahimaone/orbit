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
