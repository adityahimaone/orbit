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

/// A new folder that only this user can open. An error when it is there already.
pub fn own_folder(dir: &std::path::Path) -> std::io::Result<()> {
    #[cfg_attr(windows, allow(unused_mut))] // the folder for temporary files is the user's there
    let mut b = std::fs::DirBuilder::new();
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut b, 0o700);
    b.create(dir)
}
