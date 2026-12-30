//! What is read and done on a Windows PC. There is no fan and no temperature here: Windows gives
//! those only to a driver of the board's maker.
pub mod apps;
pub mod read;
pub mod shell;

use std::{ffi::OsStr, os::windows::ffi::OsStrExt};

/// Text as Windows takes it, with the zero at its end.
fn wide(s: impl AsRef<OsStr>) -> Vec<u16> {
    s.as_ref().encode_wide().chain([0]).collect()
}
