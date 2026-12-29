//! How busy the computer is, in the status bar and on its own page. See `crate::machine`.
use super::*;

pub const MODULE: Module = Module { id: "monitor", scope: Scope::Reads, mac_only: true, ..super::MODULE };
