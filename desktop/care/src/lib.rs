//! What Orbit Desktop knows and does about the computer itself. No windows and no Orbit here, so
//! all of it can be tested. See docs/CARE.md.
pub mod clean;
pub mod fans;
pub mod guard;
pub mod helper;
pub mod lid;
pub mod sample;
pub mod smc;
pub mod tools;

#[cfg(target_os = "macos")]
pub mod mac;
#[cfg(windows)]
pub mod win;
