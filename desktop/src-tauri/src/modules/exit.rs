//! Picks the exit node of Tailscale on this computer. See src/exit.rs.
use super::*;

pub const MODULE: Module = Module { id: "exit", scope: Scope::Runs, ..super::MODULE };
