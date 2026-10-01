# acc-core

App-level state that is not the wire format: the device model, the PONG → device projection,
and the in-process virtual device.

Source of truth (read-only):
`legacy-winui/AnimatronicsControlCenter/AnimatronicsControlCenter/Core/Models/{Device,FirmwareStatusProjection}.cs`
and `legacy-winui/.../Infrastructure/VirtualDeviceManager.cs`.

Encoding and decoding stay in `acc-protocol`; this crate only decides *what* to say and *what it
means*.

## Modules

| Module | C# origin |
|---|---|
| `device` | `Core/Models/Device.cs` — `Device`, `MotionState`, `DeviceCardStatus`, `CardStatus` / `MotionProgress` |
| `status` | `Core/Models/FirmwareStatusProjection.cs` — PONG → `Device`, including the `" (Virtual)"` suffix |
| `virtual_device` | `Infrastructure/VirtualDeviceManager.cs` — request frame in, response frame out |
| `virtual_fs` (private) | the `Dictionary<string, string>` file system and `BuildGetFilesPayload` from the same file |

## .NET behaviour reproduced on purpose

- **The virtual file system is insertion-ordered.** The C# store is a `Dictionary` that is only
  ever inserted into, so .NET enumerates it in the order `GetDefaultFileSystem` lists the paths,
  and GET_FILES inherits that order. A `HashMap` would scramble the listing, so `virtual_fs`
  keeps a `Vec`.
- **File sizes are UTF-16 code units.** `kvp.Value.Length` counts .NET chars, not UTF-8 bytes.
- **`Math.Round` is banker's rounding** for the GET_MOTORS / GET_MOTOR_STATE fixed-point fields,
  as in `acc-protocol`.
- **Error messages are cut at 64 bytes**, possibly mid-character — `BuildErrorResponse` truncates
  the UTF-8 buffer. Pinned by
  `tests/virtual_device_manager_operating_hours.rs::a_right_sized_payload_the_parser_rejects_…`.
- **A bad SET_OPERATE_TIME payload answers as device 0.** `ParseOperatingHoursPayload` throws past
  the handler into `ProcessBinaryCommand`'s catch-all, which builds `src=0, tar=0, cmd=CMD_ERROR,
  ERR_UNKNOWN` — not an error addressed to the requester. The `(Parameter 'payload')` suffix is
  .NET's `ArgumentException` formatting and is reproduced.
- **Device 1's status is recomputed on every PING.** MOTION_CTRL and POWER_CTRL still write a
  stored status for it, but `GetPingStatus` never reads that back, so the writes are dead.
- **GET_MOTOR_STATE reports motors 1 and 3 only on odd ticks.** Deliberate in the original: it
  exercises the host-side `MotorStateMerger` against the partial reports the firmware sends.
- **An undefined MOTION_CTRL action still answers OK**, while an undefined POWER_CTRL action is
  rejected with `ERR_INVALID_PARAM`.

## Deliberate deviations

- **`Func<DateTimeOffset>` becomes `UnixSecondsProvider`** (`Box<dyn Fn() -> i64 + Send + Sync>`).
  `ToUnixTimeSeconds()` is the only thing the original ever asks of the clock, and the manager has
  to be `Send` to live in Tauri state.
- **`Device.MotionCreatedAt` is `Option<DateTime<Utc>>`**, where C# uses `default(DateTime)`
  (= `DateTime.MinValue`) as the "unset" marker.
- **`Device` is plain data.** The WinUI type is an `ObservableObject` whose setters re-raise
  `CardStatus` / `MotionProgress`; those are derived methods here, since change notification moves
  to the frontend store.
- **`PowerStatus` is the `acc-protocol` enum**, not the literal `"ON"` / `"OFF"` strings.
- **`FileSystemItem` is not exported.** The GET_FILES tree is an implementation detail of the
  payload builder; the host side parses the listing back into
  `acc_protocol::deserializer::FileEntry`.
- **`round_half_even` is duplicated** from `acc-protocol`'s `wire` module, which keeps it private.

## Not in this crate yet

Still assigned to `acc-core` by `docs/migration-status.md`, deferred past Phase 5c:

- Settings model + JSON persistence, the settings path provider, and the one-time data migration.
- `BackendApiKeyStore` (PasswordVault → `keyring`).
- The IANA timezone catalog (`PingTimeSettings.cs`) and SNTP time sync.
- The operating-hours local cache and auto-sync.
- The serial / COM-raw / backend traffic taps.

`keyring`, `chrono-tz` and most of `chrono` are declared for that work and are unused today.

## Tests

`tests/` mirrors the MSTest class names so parity stays auditable:

| Rust | MSTest |
|---|---|
| `tests/virtual_device_manager_protocol.rs` | `VirtualDeviceManagerProtocolTests` |
| `tests/virtual_device_manager_operating_hours.rs` | `VirtualDeviceManagerOperatingHoursTests` |
| `tests/firmware_status_projection.rs` | `FirmwareStatusProjectionTests` |

Three cases from `VirtualDeviceManagerProtocolTests` (`EvaluateSaveResponse_*`) and two from
`FirmwareStatusProjectionTests` (`TryParsePongResponse_*`) test `acc-protocol` code and live in
that crate's suite instead.

```
cargo test -p acc-core
cargo clippy -p acc-core --all-targets -- -D warnings
```
