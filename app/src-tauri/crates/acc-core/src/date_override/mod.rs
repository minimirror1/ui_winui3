//! Date overrides (「날짜별 예외」): a date, or a range, on which some devices are closed or keep other
//! hours than their weekly schedule.
//!
//! A device only knows seven weekday lines, so an override is applied by writing the line of its
//! weekday once that date is the nearest one with that weekday, and restored by writing the weekly
//! baseline back after the date has passed ([`desired`]).
//!
//! **READ = `Setting/MT_SC.TXT` · WRITE = SET_OPERATE_TIME · VERIFY = re-read `MT_SC.TXT`.** Nothing
//! here sends anything: [`book::OverrideBook`] decides which device needs which week, [`cycle`] says
//! what one job does next, and the worker in `acc_backend::date_override` performs it. This module is I/O-free except for its three files, so all of it is tested here —
//! the app crate does not build without the GUI system libraries.
//!
//! Local to this PC: no server call, no sync with another ACC PC.

pub mod audit;
pub mod book;
pub mod cycle;
pub mod desired;
pub mod model;
mod store;
pub mod triggers;

pub use audit::{AuditEvent, AuditLog};
pub use book::{MutationError, OverrideBook, OverridePaths, Planned};
pub use cycle::{JobCycle, Step};
pub use model::*;
pub use triggers::{ReconcileRequest, Trigger};
