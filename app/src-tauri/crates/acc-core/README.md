# acc-core

App-level state that is not the wire format: the device model, the PONG → device projection, the
in-process virtual device, and the persistence / time layer (settings files, the credential store,
the timezone catalog, SNTP, the operating-hours cache, and the one-shot data migration).

Source of truth (read-only):
`legacy-winui/AnimatronicsControlCenter/AnimatronicsControlCenter/Core/Models/{Device,FirmwareStatusProjection}.cs`,
`Core/Protocol/PingTimeSettings.cs`, `Core/Utilities/SntpPacket.cs` and
`legacy-winui/.../Infrastructure/{VirtualDeviceManager,SettingsService,BackendApiKeyStore,BackendSettingsPathProvider,NetworkTimeService,OperatingHoursCache}.cs`.

Encoding and decoding stay in `acc-protocol`; this crate only decides *what* to say and *what it
means*.

Nothing here touches Tauri: every filesystem root is a constructor argument (`SettingsPaths`) and
the credential store is a trait (`ApiKeyStore`), so the whole layer is testable off Windows.

## Modules

| Module | C# origin |
|---|---|
| `device` | `Core/Models/Device.cs` — `Device`, `MotionState`, `DeviceCardStatus`, `CardStatus` / `MotionProgress` |
| `status` | `Core/Models/FirmwareStatusProjection.cs` — PONG → `Device`, including the `" (Virtual)"` suffix |
| `virtual_device` | `Infrastructure/VirtualDeviceManager.cs` — request frame in, response frame out |
| `virtual_fs` (private) | the `Dictionary<string, string>` file system and `BuildGetFilesPayload` from the same file |
| `settings` | `Infrastructure/SettingsService.cs` + `Core/Interfaces/ISettingsService.cs` — `app-settings.json` (14 keys + `launchAtStartup`) and `backend-settings.json` (12 keys) |
| `paths` | `Infrastructure/BackendSettingsPathProvider.cs` — the settings directory and its three files |
| `migrate` | new — the one-shot copy out of the WinUI locations |
| `secret` | `Infrastructure/BackendApiKeyStore.cs` — `PasswordVault` → `keyring` (Windows); encrypted owner-only file `secret/file.rs` (Linux/Unix) |
| `timezone` | `Core/Protocol/PingTimeSettings.cs` — the ten IANA zones and the PING time payload factory |
| `country` | new — the ISO 3166-1 alpha-2 list (`app/src/data/iso3166-1-alpha-2.json`, shared with the frontend) and the strict `parse_country_code` allowlist check |
| `time_sync` | `Core/Utilities/SntpPacket.cs` + `Infrastructure/NetworkTimeService.cs` |
| `ops_cache` | `Infrastructure/OperatingHoursCache.cs` — `operating-hours-cache.json` |
| `traffic` | `Infrastructure/SerialTrafficTap.cs` + `Infrastructure/ComRawTrafficTap.cs` — both taps as one `TrafficTap` |
| `startup` | new — "launch at Windows startup": the HKCU Run value (launcher path, first-run default ON, user-off never re-enabled, path self-heal) behind a `RunKey` trait; see `docs/remote-update.md` §10 "시작프로그램 등록" |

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

### …in the traffic taps

- **The two C# taps are one `TrafficTap`.** They differed only in a capture gate (`ComRawTrafficTap`
  defaults off), whether TX/RX counters were kept, and a text-entry method — all fields, not types.
- **`EntryRecorded` became `drain_pending`.** The host polls it on a 75ms timer and emits one
  batched Tauri event per tick, because IPC serialisation costs far more than a WinUI binding update
  (`docs/architecture.md` §3.3). The pending queue carries `SerialMonitorViewModel`'s own 2,000-entry
  cap, so a stalled consumer drops the oldest rather than growing without bound.
- **Entries carry a monotonic `seq`.** C# found an entry again by record identity; a web frontend
  gets plain JSON and needs a stable key for React rows and for the selected packet.
- **Empty byte frames are dropped by both taps.** `ComRawTrafficTap` already did this;
  `SerialTrafficTap` would have logged a blank line and bumped a counter. No caller records one.

### …in the settings layer

- **`0` and "absent" are the same value.** `LoadAppSettings` reads `settings.LastBaudRate == 0 ?
  default : value`, and in C# a key the JSON does not carry *is* 0, so a literal
  `"lastBaudRate": 0` also means 115200. `pingIntervalSeconds` uses a `< 0.1` floor instead.
- **Two backend keys have no such guard.** `isBackendSyncEnabled` and
  `backendSyncIntervalSeconds` are assigned straight from the file, so a `backend-settings.json`
  written before they existed switches sync **off** and drops the interval to **0** rather than
  keeping the `true` / `5` defaults. Pinned by
  `tests/backend_settings_source.rs::backend_settings_without_sync_keys_read_as_…`.
- **`pingUtcOffsetMinutes` has no guard either**, so a file without it reads as 0 — which matches
  no Korean zone, which is how the legacy-timezone migration ends up at the Seoul fallback.
- **The ping timezone migration reads the values from its own load.** `MigrateLegacyPingTimeZoneId`
  uses the country code and offset assigned immediately above it in `LoadAppSettings`, not the
  defaults, so the assignment order in `AppSettings::apply` is load-bearing.
- **Unknown JSON keys are dropped, not preserved.** `System.Text.Json` ignores them on read and
  does not write them back, and `serde` does the same by default, so a round trip through either
  app loses a key the other added.
- **The scan range normalises on save and on load, not on assignment.** `ScanStartId = 20,
  ScanEndId = 5` stays that way in memory and comes back as `(5, 20)`.
- **A blank API key deletes the credential** instead of storing an empty one, so "no key
  configured" has a single representation.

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

### …in the traffic taps

- **The two C# taps are one `TrafficTap`.** They differed only in a capture gate (`ComRawTrafficTap`
  defaults off), whether TX/RX counters were kept, and a text-entry method — all fields, not types.
- **`EntryRecorded` became `drain_pending`.** The host polls it on a 75ms timer and emits one
  batched Tauri event per tick, because IPC serialisation costs far more than a WinUI binding update
  (`docs/architecture.md` §3.3). The pending queue carries `SerialMonitorViewModel`'s own 2,000-entry
  cap, so a stalled consumer drops the oldest rather than growing without bound.
- **Entries carry a monotonic `seq`.** C# found an entry again by record identity; a web frontend
  gets plain JSON and needs a stable key for React rows and for the selected packet.
- **Empty byte frames are dropped by both taps.** `ComRawTrafficTap` already did this;
  `SerialTrafficTap` would have logged a blank line and bumped a counter. No caller records one.

### …in the settings layer

- **The settings root is injected, not discovered.** `BackendSettingsPathProvider` resolves
  `ApplicationData.Current.LocalFolder.Path` in its own constructor, which is why
  `IBackendSettingsPathProvider` exists; `SettingsPaths::new(root)` takes the directory instead, so
  tests pass a temp directory and the host passes `app_local_data_dir()`.
- **There is no `SettingsService`.** The C# type is one object with 27 properties that persists
  into two files plus a credential store. Here the three pieces are independent —
  `AppSettings::load/save`, `BackendSettings::load/save`, `ApiKeyStore::load/save` — and the caller
  sequences them. One consequence is worth having: `BackendSettings` has no API-key field at all,
  so writing the key into the JSON is not a bug to guard against but a thing that cannot be
  expressed.
- **Saving returns a `Result`.** Every C# save is wrapped in `catch {}`, so a failed write is
  silent today; `migration-status.md` §4 lists surfacing it as an intended change. *Loading* still
  falls back to defaults without reporting, matching C#.
- **`Theme` normalises at the file boundary, not in a setter.** The C# property normalises on
  assignment, so an unknown theme cannot be held even in memory. `AppSettings::theme` is a plain
  field (a private field would block `..Default::default()` for every caller), and
  `normalize_theme` runs on every load and every save — the file still cannot hold anything but
  `Default` / `Light` / `Dark`.
- **`Dictionary<int, string>` becomes `BTreeMap<i32, String>`**, so
  `backendDeviceObjectMappings` comes out in key order rather than .NET insertion order. The JSON
  shape (`{"2": "obj-1"}`) is identical, and nothing hashes or checksums the file.
- **A JSON `null` where C# tolerates one per field fails the whole parse.** C# falls back
  field-by-field; `serde` rejects `null` for a `String` and the load then falls back to *all*
  defaults. The two collection fields (`backendDeviceObjectMappings`, `backendServerObjects`) are
  `Option` and do accept `null`, because C# guards them explicitly with `?? new()`. WinUI never
  writes a null for the others.
- **`BackendServerObjectMappingSource` is declared here as well as in `acc-backend`.** That crate
  depends on this one, so its copy cannot be reused; the two should collapse onto this one when
  Phase 9 wires the settings screen.
- **The WinRT `ApplicationData.LocalSettings` mirror is not ported.** `SettingsService.Load` falls
  back to it only when `app-settings.json` is missing, and `Save` has always written both, so the
  JSON file is authoritative for anyone who has saved settings since it shipped. See "Known gaps".
- **`NetworkTimeService` is synchronous and has no timer.** `Start(TimeSpan)` belongs to the Phase
  10 background task and `StatusChanged` becomes a Tauri event, so this type only syncs once, on
  demand, and the caller reads `status()` afterwards. The transport is injected; `udp_transport` is
  the real one, blocking with a 3-second read timeout.
- **`read_timestamp` keeps whole seconds exact.** C# folds both NTP words into one `double` and
  calls `AddSeconds`; scaling only the fractional word avoids losing resolution at 4e9 seconds.
- **The operating-hours cache has its own JSON DTO.** `acc_protocol`'s
  `OperatingHoursSchedule` carries no `serde` derives (that crate has no serialization dependency),
  so `ops_cache` owns the shape. It matches the C# file key for key, `isClosed` included by its
  absence.
- **A short cache is a corrupt cache.** `ops_cache::load` returns `None` unless the file holds all
  seven days (`acc_protocol::operating_hours::is_complete_week`), where C#'s `LoadAsync` returns
  whatever deserializes. The Operating Hours screen offers a cached schedule for sending to devices,
  and a short list would reach it with the missing days filled in as 09:00–22:00.
- **The cache is scoped to the configured store.** It is still one file, but
  `ops_cache::save_for_store` adds a `configuredStoreId` key (the backend-settings id the schedule
  was requested with) and `ops_cache::load_for_store` returns `None` unless it matches — or, for a
  file without the key (older ACC, WinUI), unless `storeId` does. Otherwise switching stores and
  then failing a load would offer the previous store's hours for sending. WinUI ignores the key.

## Wiring it up (Phase 9 / 10)

`acc-core` never asks where anything lives, so the host supplies both roots at startup:

```rust
// Phase 9, in the Tauri `setup` hook.
let paths = SettingsPaths::new(app.path().app_local_data_dir()?);

// Before the first load, once: bring the WinUI files over if they are not here yet.
// `local_app_data` is `%LOCALAPPDATA%` — `dirs::data_local_dir()` or the Tauri equivalent.
let report = migrate::migrate_settings(&paths, &migrate::legacy_roots_in(&local_app_data));
if report.copied_any() { /* tell the operator their settings were imported */ }
for (file, error) in report.failures() { /* and which ones were not */ }

let app_settings = AppSettings::load(&paths.app_settings_file());
let backend = BackendSettings::load(&paths.backend_settings_file());
let api_key = KeyringApiKeyStore::with_data_dir(paths.root()).load()?;   // Credential Manager / .secrets file
let schedule = ops_cache::load_for_store(&paths.operating_hours_cache_file(), &backend.store_id);
```

`timezone::create_ping_time_payload(&app_settings.ping_country_code,
Some(&app_settings.ping_time_zone_id), time_service.utc_now())` is exactly the
`acc_xbee::serial::PingTimeSource` the serial service has been waiting for since Phase 6b.

## Known gaps

- **The `keyring` ↔ `PasswordVault` handshake is unverified on real hardware.** `keyring` with
  `windows-native` and WinRT's `PasswordVault` both write the Windows Credential Manager under
  `AnimatronicsControlCenter.BackendApi` / `X-API-Key`, so an existing key should be readable with
  no migration — but no test off Windows can prove it (Unix builds don't use `keyring` at all, see
  below). `migration-plan.md` Phase 8 flags this as needing a check on a PC that
  has run the WinUI build. Until then, leave the manual re-entry path available.
- **Off Windows the key is a file, not an OS keyring.** `FileApiKeyStore` keeps it in
  `<data_dir>/.secrets/api-key.enc` (dir 0700, files 0600, written via a 0600 temp file + fsync +
  rename), XChaCha20-Poly1305 under `HKDF-SHA256(install.key, salt = /etc/machine-id)`. The real
  protection is the file permissions; the encryption only keeps the key out of casual greps,
  backups and copied data dirs (a `.secrets/` copied to another machine does not decrypt). It does
  not stop code running as the same OS user. An undecryptable file loads as a `Crypto` error with
  a fixed message; saving the key again overwrites it. The Secret Service is not used (absent on
  headless boxes; `keyring`'s pure-Rust backend needs a second `zbus` major; a locked collection
  can block on an unlock prompt). `acc-update`'s snapshot excludes `.secrets`.
  Pinned by `tests/file_api_key_store.rs` (temp dirs, explicit machine binding only).
- **`udp_transport` is untested** — it needs the network.
- **Pre-JSON WinUI installs are not readable.** A PC whose `app-settings.json` never got written
  (so, one that never saved settings after that file was introduced) still has its values in
  `ApplicationData.LocalSettings` / `settings.dat`, which nothing here reads and `migrate` does not
  copy. Those operators fall back to defaults.
- **`SerialService`'s two operating-hours calls are still absent** from `acc-xbee` (deferred from
  Phase 6b). The cache and the schedule type are ready for them now.

## Not in this crate yet

Still assigned to `acc-core` by `docs/migration-status.md`:

- The serial / COM-raw / backend traffic taps.

## Tests

`tests/` mirrors the MSTest class names so parity stays auditable:

| Rust | MSTest |
|---|---|
| `tests/virtual_device_manager_protocol.rs` | `VirtualDeviceManagerProtocolTests` |
| `tests/virtual_device_manager_operating_hours.rs` | `VirtualDeviceManagerOperatingHoursTests` |
| `tests/firmware_status_projection.rs` | `FirmwareStatusProjectionTests` |
| `tests/backend_settings_source.rs` | `BackendSettingsSourceTests` |
| `tests/ping_time_settings.rs` | `PingTimeSettingsTests` |
| `tests/ping_time_zone_settings.rs` | `PingTimeZoneSettingsTests` |
| `tests/sntp_packet.rs` | `SntpPacketTests` |
| `tests/network_time_service.rs` | `NetworkTimeServiceTests` |
| `tests/operating_hours_cache.rs` | `OperatingHoursCacheTests` |
| `tests/backend_api_key_store.rs` | — (behaviour MSTest only covered by grepping the C# source) |
| `tests/settings_migration.rs` | `BackendSettingsPathProviderTests` + new migration cases |

Three cases from `VirtualDeviceManagerProtocolTests` (`EvaluateSaveResponse_*`) and two from
`FirmwareStatusProjectionTests` (`TryParsePongResponse_*`) test `acc-protocol` code and live in
that crate's suite instead.

Four MSTest cases have no counterpart, each because what they assert is not in this crate:

| MSTest | Why |
|---|---|
| `BackendSettingsPathProvider_UsesApplicationLocalFolderForPackagedApps` | reads `BackendSettingsPathProvider.cs` as text and greps for `ApplicationData.Current.LocalFolder.Path`. `tests/settings_migration.rs` asserts the property it protected — three files, one injectable directory — against the real type. |
| `BackendApiKeyStore_MissingCredentialUsesExceptionFreeLookup` | greps for `RetrieveAll()`, a WinRT API choice. `tests/backend_api_key_store.rs` pins the behaviour instead: a missing credential reads as `""`. |
| `SynchronizeAsync_RaisesStatusChanged` | the `StatusChanged` event becomes a Tauri event emitted by the caller. The state it would carry is asserted by every `network_time_service.rs` case. |
| `Start_TriggersInitialSynchronization` | `Start(TimeSpan)` and its timer are the Phase 10 background task. |

No test in this crate reads or writes a real OS secret: they all use `MemoryApiKeyStore`.

```
cargo test -p acc-core
cargo clippy -p acc-core --all-targets -- -D warnings
```
