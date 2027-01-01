//! Notifications with buttons. What they are about comes from the other modules.
use super::*;

pub const MODULE: Module = Module { id: "notify", scope: Scope::Writes, ops: &["ack"], ..super::MODULE };
