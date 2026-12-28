//! Orbit on the Touch Bar of a MacBook Pro. What it shows comes from the other modules.
use super::*;

pub const MODULE: Module = Module { id: "touchbar", scope: Scope::Private, mac_only: true, ..super::MODULE };
