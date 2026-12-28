//! What differs between a Mac and Windows. The Linux version exists for tests only.
#[cfg_attr(target_os = "macos", path = "mac.rs")]
#[cfg_attr(windows, path = "windows.rs")]
#[cfg_attr(not(any(windows, target_os = "macos")), path = "other.rs")]
mod here;
pub use here::*;
use serde::Serialize;

/// A program that can open a folder.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Program {
    pub id: String,
    pub name: String,
}
