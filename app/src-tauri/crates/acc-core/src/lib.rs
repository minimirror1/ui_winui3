//! App-level state that is not the wire protocol: the [`device`] model, the PONG → device
//! [`status`] projection, and the in-process [`virtual_device`] that stands in for firmware.
//!
//! Faithful port of `legacy-winui/.../Core/Models/{Device,FirmwareStatusProjection}.cs` and
//! `legacy-winui/.../Infrastructure/VirtualDeviceManager.cs`. Encoding and decoding stay in
//! `acc-protocol`; this crate only decides *what* to say and *what it means*.
//!
//! Still to land here (see `docs/migration-status.md`): settings persistence, the IANA
//! timezone catalog, SNTP time sync, the operating-hours cache, and the traffic taps.

#![forbid(unsafe_code)]

pub mod device;
pub mod status;
pub mod virtual_device;

mod virtual_fs;

pub use device::{Device, DeviceCardStatus, MotionState};
pub use virtual_device::{UnixSecondsProvider, VirtualDeviceManager};
