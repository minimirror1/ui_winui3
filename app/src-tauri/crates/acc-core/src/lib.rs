//! App-level state that is not the wire protocol: the [`device`] model, the PONG → device
//! [`status`] projection, the in-process [`virtual_device`] that stands in for firmware, and the
//! persistence and time layer — [`settings`], [`paths`], [`migrate`], [`secret`], [`timezone`],
//! [`time_sync`] and [`ops_cache`].
//!
//! Faithful port of `legacy-winui/.../Core/Models/{Device,FirmwareStatusProjection}.cs`,
//! `Core/Protocol/PingTimeSettings.cs`, `Core/Utilities/SntpPacket.cs` and
//! `legacy-winui/.../Infrastructure/{VirtualDeviceManager,SettingsService,BackendApiKeyStore,
//! BackendSettingsPathProvider,NetworkTimeService,OperatingHoursCache}.cs`. Encoding and
//! decoding stay in `acc-protocol`; this crate only decides *what* to say and *what it means*.
//!
//! Nothing here touches Tauri. Every filesystem root is a parameter ([`paths::SettingsPaths`])
//! and the credential store is a trait ([`secret::ApiKeyStore`]), so the whole layer is testable
//! off Windows; the host injects `app_local_data_dir()` at startup.
//!
//! Still to land here (see `docs/migration-status.md`): the backend traffic tap. The serial /
//! COM-raw taps are [`traffic`].

#![forbid(unsafe_code)]

pub mod country;
pub mod date_override;
pub mod device;
pub mod host;
pub mod legacy_import;
pub mod link_kind;
pub mod migrate;
pub mod oplog;
pub mod ops_cache;
pub mod paths;
pub mod ping_stats;
pub mod saved_devices;
pub mod scan_cancel;
pub mod secret;
pub mod settings;
pub mod startup;
pub mod status;
pub mod time_sync;
pub mod timezone;
pub mod traffic;
pub mod virtual_device;

mod virtual_fs;

pub use device::{Device, DeviceCardStatus, MotionState};
pub use link_kind::LinkKind;
pub use paths::SettingsPaths;
pub use secret::{ApiKeyStore, KeyringApiKeyStore, MemoryApiKeyStore};
pub use settings::{AppSettings, BackendSettings, SettingsError};
pub use traffic::{TrafficCounts, TrafficDirection, TrafficEntry, TrafficTap};
pub use virtual_device::{UnixSecondsProvider, VirtualDeviceManager};
