//! Opens the folder where an agent worked on a card, in the owner's editor or terminal.
use super::*;

pub const MODULE: Module = Module { id: "open", scope: Scope::Runs, ..super::MODULE };
