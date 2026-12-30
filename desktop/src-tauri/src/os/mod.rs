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

/// Seconds that the clock here is ahead of UTC at that moment.
#[cfg(unix)]
pub fn zone(at: i64) -> i64 {
    use std::ffi::{c_char, c_int, c_long};
    #[repr(C)]
    struct Tm {
        parts: [c_int; 9],
        ahead: c_long,
        name: *const c_char,
    }
    unsafe extern "C" {
        fn localtime_r(at: *const c_long, out: *mut Tm) -> *mut Tm;
    }
    let mut tm = Tm { parts: [0; 9], ahead: 0, name: std::ptr::null() };
    // time_t is as wide as a long on the systems that this runs on.
    let at = at as c_long;
    if unsafe { localtime_r(&at, &mut tm) }.is_null() { 0 } else { tm.ahead as i64 }
}

/// A new folder that only this user can open. An error when it is there already.
pub fn own_folder(dir: &std::path::Path) -> std::io::Result<()> {
    #[cfg_attr(windows, allow(unused_mut))] // the folder for temporary files is the user's there
    let mut b = std::fs::DirBuilder::new();
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut b, 0o700);
    b.create(dir)
}

#[cfg(all(test, unix))]
mod tests {
    #[test]
    fn the_clock_here_is_near_utc() {
        let z = super::zone(1_800_000_000);
        assert!((-14 * 3600..=14 * 3600).contains(&z) && z % 900 == 0, "{z}");
    }
}
