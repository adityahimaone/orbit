//! A new card from any app, with one key.
use super::*;

pub const MODULE: Module = Module { id: "capture", scope: Scope::Writes, ops: &["card"], ..super::MODULE };
