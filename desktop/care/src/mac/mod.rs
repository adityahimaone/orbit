//! Everything that asks macOS. The arithmetic and the decisions are elsewhere and tested there.
#![allow(deprecated)] // libc marks the mach calls as moved to another crate; they are the same calls
pub mod iokit;
pub mod read;
pub mod smc;
