# Scan dialog + saved device list — implementation plan

Written: 2026-10-09. Branch: `feature/scan-saved-devices`. App: `app/` (Tauri 2 + React/TS +
Zustand + Rust workspace under `app/src-tauri`).

This document is the whole spec. Three implementer runs execute it as Stage A / B / C (§9) without
re-deriving anything here. Every file path, type, command name and i18n key below is the one to
use. Korean UI strings are given inline; English is the `en.json` counterpart.

---

## 1. Intent summary

**작업1 — scan dialog.** Today `routes/dashboard/DashboardPage.tsx` scans inline (two `Input`s,
the `장치 검색` button, a bare `Progress`). The legacy WinUI app had a modal `ScanDialog`; the
port dropped it. This brings a dialog back, richer than the original:

- `장치 검색` opens a `Dialog` (the existing `components/ui/dialog.tsx`, no Radix) holding the
  range inputs, `검색 시작`, a progress bar with a numeric `%` and `scanned/total`, a scrolling
  text log with one line per probed ID (`조회 중` / `발견` / `응답 없음` / `오류`), a
  `완료 시 닫기` checkbox (default checked) and `닫기`.
- Per-ID lines come from a **new Rust event** `device://scan-log` emitted by `device_scan`
  before and after every `ping_device` (§3.1). `device://scan-progress` is unchanged.
- The `완료 시 닫기` preference persists in `localStorage` (`acc:scanDialogCloseOnComplete`),
  the same pattern as `shell/apiKeyPromptSkip.ts` and `acc:recentPorts`. It is a UI-only
  preference, so it does not touch `app-settings.json` or `AppSettingsDto`.
- The scan itself still lives in `stores/deviceStore.ts` (`scan()`), not in the dialog: closing
  the dialog mid-scan does not stop the scan (nothing can — `device_scan` holds the port), and the
  dashboard's existing inline `Progress` keeps showing it. The boot scan from
  `shell/useLastPortAutoConnect.ts` stays dialog-less; its log still accumulates in the store, so
  opening the dialog afterwards shows what the boot scan did.

**작업2 — saved device list.** A versioned JSON file `saved-devices.json` next to
`app-settings.json` records the operator's expected devices. The dashboard shows, per card and in a
summary line, whether a device comes from the saved list, the scan, or both; after **every** scan
completion (boot, manual, virtual mode) it compares the result with the saved list, shows a
banner for missing devices, calls a server-report stub (TODO, no network), and retries the missing
IDs with `device_ping` three times at 10-second intervals. Missing devices render as placeholder
cards so the "saved only" state is visible. An in-app editor dialog edits the list; the raw file is
never hand-edited by the UI.

Korean strings that appear in the UI (full key list in §4.6):

| Element | ko | en |
|---|---|---|
| Dialog title | 장치 검색 (existing `ScanDialog_Title`) | Scan Devices |
| Checkbox | 완료 시 닫기 | Close on completion |
| Progress text | `{{percent}}% ({{scanned}}/{{total}})` | same |
| Save button | 검색 결과를 저장 목록으로 저장 | Save scan result as device list |
| Editor title | 저장 장치 목록 편집 | Edit saved device list |
| Badge: both | 저장+검색 | Saved+Scan |
| Badge: scan only | 검색 | Scan |
| Badge: saved only (placeholder) | 저장 목록 | Saved |
| Banner | 저장된 장치 {{count}}대가 검색되지 않았습니다 (ID {{ids}}) | {{count}} saved device(s) not found (ID {{ids}}) |
| Summary | 저장 {{saved}} · 검색 {{scanned}} · 일치 {{both}} · 누락 {{missing}} · 추가 {{extra}} | Saved {{saved}} · Scanned {{scanned}} · Both {{both}} · Missing {{missing}} · Extra {{extra}} |

Constraints honoured throughout: `legacy-winui/` untouched; no server networking (the report hook
is a typed stub); PowerTab / SlideToUnlock / file-save / relay-unlock code and tests untouched;
retry pings go through the existing `device_ping` command and never overlap a running scan (§5);
`deviceStore.devices`/`order` stay **scan-only** so `stopAll`, status polling and the Rust
`device_roster` keep their current meaning — merging with the saved list happens in a pure view
model (§4.3).

---

## 2. Saved-list data model, file location, format

### 2.1 Location

`<app_local_data_dir>/saved-devices.json` — the directory `AppState::new` already receives and
`acc_core::paths::SettingsPaths` already resolves `app-settings.json` in.

Add to `app/src-tauri/crates/acc-core/src/paths.rs`:

```rust
/// The operator's expected-device list (`docs/scan-saved-devices-plan.md` §2).
pub const SAVED_DEVICES_FILE_NAME: &str = "saved-devices.json";

impl SettingsPaths {
    pub fn saved_devices_file(&self) -> PathBuf {
        self.root.join(SAVED_DEVICES_FILE_NAME)
    }
}
```

Do **not** add it to `MIGRATED_FILE_NAMES` — WinUI never had this file.

### 2.2 File format (version 1)

```json
{
  "version": 1,
  "savedAt": "2026-10-09T03:12:45Z",
  "devices": [
    { "id": 1, "name": "Device 1" },
    { "id": 3, "name": "Left Arm", "note": "2F 쇼윈도" }
  ]
}
```

Rules (enforced by `validate` on save and re-checked on load):

- `version` must be exactly `1`. A larger value → `UnsupportedVersion` (the UI says the file was
  written by a newer app; the editor can still overwrite it).
- `id` ∈ `1..=255` (same bound as `device_scan`'s clamp), unique, stored sorted ascending.
- `name` is trimmed; an empty name is stored as `"Device {id}"` (the same fallback `DeviceCard`
  renders).
- `note` is optional; `None` is omitted from the JSON (`skip_serializing_if`), never written as
  `null`.
- At most 255 entries (follows from unique ids).
- `savedAt` is RFC 3339 UTC with second precision, stamped by Rust on every save.

### 2.3 Rust module — `acc_core::saved_devices`

New file `app/src-tauri/crates/acc-core/src/saved_devices.rs`, exported from `lib.rs`
(`pub mod saved_devices;`). Mirrors `ops_cache.rs` in shape; unlike it, corruption is reported,
not swallowed, because the operator must know their list could not be read.

```rust
pub const SAVED_DEVICES_FORMAT_VERSION: u32 = 1;
pub const MIN_DEVICE_ID: i32 = 1;
pub const MAX_DEVICE_ID: i32 = 255;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedDevice {
    pub id: i32,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedDeviceList {
    pub version: u32,
    pub saved_at: String,
    pub devices: Vec<SavedDevice>,
}

#[derive(Debug, thiserror::Error)]
pub enum SavedDevicesError {
    #[error("saved device list could not be read: {path}")]
    Read { path: PathBuf, #[source] source: std::io::Error },
    #[error("saved device list is corrupt: {reason}")]
    Corrupt { path: PathBuf, reason: String },
    #[error("saved device list version {found} is newer than this app supports ({supported})")]
    UnsupportedVersion { found: u32, supported: u32 },
    #[error("invalid saved device list: {0}")]
    Invalid(String),
    #[error(transparent)]
    Write(#[from] crate::settings::SettingsError),
}

/// `Ok(None)` when the file does not exist; `Err(Corrupt | UnsupportedVersion | Invalid)` when it
/// exists but cannot be used. Never returns defaults for a bad file (unlike `AppSettings::load`).
pub fn load(path: &Path) -> Result<Option<SavedDeviceList>, SavedDevicesError>;

/// Validates + normalizes `devices` (sort by id, trim names, apply the "Device {id}" fallback),
/// stamps `version` and `saved_at` (from `now`), writes atomically, returns what was written.
pub fn save(path: &Path, devices: Vec<SavedDevice>, now: DateTime<Utc>)
    -> Result<SavedDeviceList, SavedDevicesError>;

/// Removes the file. A missing file is `Ok(())`.
pub fn clear(path: &Path) -> Result<(), SavedDevicesError>;

/// Pure: duplicate / out-of-range ids → `Invalid`; returns the normalized, sorted list.
pub fn validate(devices: Vec<SavedDevice>) -> Result<Vec<SavedDevice>, SavedDevicesError>;
```

`acc-core` already depends on `chrono`, `serde`, `serde_json`, `thiserror` and has `tempfile` as a
dev-dependency, so no `Cargo.toml` change is needed.

### 2.4 Atomic write

Add to `app/src-tauri/crates/acc-core/src/settings.rs`, next to `write_json` (which stays as-is —
`app-settings.json` writers are not changed in this work):

```rust
/// `write_json`, but via `<path>.tmp` + `fs::rename` so a crash mid-write never leaves a
/// half-written file where a valid one was. `rename` replaces an existing target on both
/// Windows (`MOVEFILE_REPLACE_EXISTING`) and POSIX.
pub(crate) fn write_json_atomic<T: Serialize>(path: &Path, value: &T) -> Result<(), SettingsError> {
    // create_dir_all(parent) → serde_json::to_string_pretty → fs::write(tmp) → fs::rename(tmp, path)
    // On any error after the tmp was created, best-effort remove the tmp.
}
```

The tmp name is `saved-devices.json.tmp` (sibling, same directory, so the rename is same-volume).

### 2.5 Corrupt-file handling

- `load` distinguishes missing (`Ok(None)`) from corrupt/unsupported (`Err`). The command layer
  maps `Err` to a `String`; the frontend store keeps it in `loadError` and the dashboard renders a
  one-line notice with a button that opens the editor empty. Saving from the editor overwrites the
  bad file. No automatic rename/backup/deletion of the corrupt file (simplicity; the operator can
  open the folder via `OpenSettingsFolder_Button` which already exists on the settings page).
- An `Invalid` list on disk (e.g. a hand-edited duplicate id) is treated the same as corrupt.

### 2.6 Tauri commands and ts-rs DTOs

New file `app/src-tauri/src/commands/saved_devices.rs`:

```rust
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/SavedDeviceDto.ts")]
pub struct SavedDeviceDto {
    pub id: i32,
    pub name: String,
    pub note: Option<String>,   // → `note: string | null`
}

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/SavedDeviceListDto.ts")]
pub struct SavedDeviceListDto {
    pub version: u32,
    pub saved_at: String,
    pub devices: Vec<SavedDeviceDto>,
}

/// `Ok(None)` = no file yet. `Err(msg)` = file exists but is unusable (§2.5).
#[tauri::command]
pub fn saved_devices_load(state: State<AppState>) -> Result<Option<SavedDeviceListDto>, String>;

/// Validates, normalizes, stamps `savedAt`, writes atomically. Returns the stored list.
#[tauri::command]
pub fn saved_devices_save(state: State<AppState>, devices: Vec<SavedDeviceDto>)
    -> Result<SavedDeviceListDto, String>;

/// Deletes the file. Idempotent.
#[tauri::command]
pub fn saved_devices_clear(state: State<AppState>) -> Result<(), String>;
```

`AppState` gets `pub saved_devices_file: PathBuf` (set in `AppState::new` from
`paths.saved_devices_file()`). The list is **not** cached in `AppState` — the file is the source of
truth and is read on demand; the frontend store caches it for rendering.

ts-rs export: as for every other DTO, `cargo test` inside `app/src-tauri` runs the generated
`export_bindings_*` tests and writes `app/src/ipc/SavedDeviceDto.ts`, `SavedDeviceListDto.ts`,
`ScanLogPayload.ts`, `ScanLogPhase.ts`. Commit only those four generated files; `cargo test
--workspace` also rewrites ~10 unrelated DTOs with cosmetic diffs — discard those.

---

## 3. Rust changes

### 3.1 Events — `app/src-tauri/src/events.rs`

```rust
/// Emitted twice per id by `device_scan` (before and after `ping_device`) — see
/// `routes/dashboard/ScanDialog.tsx`'s log. Carries the probe result, never a timer.
pub const DEVICE_SCAN_LOG: &str = "device://scan-log";
```

### 3.2 `app/src-tauri/src/commands/device.rs`

Add next to `ScanProgressPayload`:

```rust
/// One line of the scan dialog's log. `probing` goes out before the PING, one of the other three
/// after it. `message` is the device name for `found`, the error text for `error`, empty
/// otherwise; the frontend localizes the sentence itself from `phase`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export, export_to = "../../src/ipc/ScanLogPhase.ts")]
pub enum ScanLogPhase { Probing, Found, Timeout, Error }

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/ScanLogPayload.ts")]
pub struct ScanLogPayload {
    pub id: i32,
    pub phase: ScanLogPhase,
    pub message: String,
    /// Wall time the PING took, 0 for `probing`. `u32` so ts-rs maps it to `number`.
    pub elapsed_ms: u32,
}

fn scan_log(app: &AppHandle, id: i32, phase: ScanLogPhase, message: impl Into<String>, elapsed_ms: u32) {
    let _ = app.emit(DEVICE_SCAN_LOG, ScanLogPayload { id, phase, message: message.into(), elapsed_ms });
}
```

`device_scan` loop body becomes:

```rust
for (step, id) in (start..=end).enumerate() {
    scan_log(&app, id, ScanLogPhase::Probing, "", 0);
    let started = Instant::now();
    let pinged = service.ping_device(id as u8).await;
    let elapsed_ms = u32::try_from(started.elapsed().as_millis()).unwrap_or(u32::MAX);
    let device = match pinged {
        Ok(device) => device,
        Err(err) => {
            scan_log(&app, id, ScanLogPhase::Error, err.to_string(), elapsed_ms);
            return Err(err.to_string());           // unchanged: an error still aborts the scan
        }
    };
    match &device {
        Some(found_device) => scan_log(&app, id, ScanLogPhase::Found, found_device.name.clone(), elapsed_ms),
        None => scan_log(&app, id, ScanLogPhase::Timeout, "", elapsed_ms),
    }
    if let Some(device) = device { found.push(device); }
    // … existing DEVICE_SCAN_PROGRESS emit unchanged …
}
```

`None` from `ping_device` is "no response within `response_timeout_seconds`", which is what the
`timeout` phase means; a virtual-mode id the simulator does not answer for reports the same.

`device_ping` is **unchanged** (the retry uses it as-is).

### 3.3 `app/src-tauri/src/commands/saved_devices.rs` — §2.6. Error mapping:

| `SavedDevicesError` | command `Err` string (shown by the UI) |
|---|---|
| `Read` | `저장 장치 목록 파일을 읽을 수 없습니다: {source}` |
| `Corrupt` | `저장 장치 목록 파일이 손상되었습니다: {reason}` |
| `UnsupportedVersion` | `저장 장치 목록 파일 버전({found})이 이 앱보다 새롭습니다` |
| `Invalid` | `저장 장치 목록이 올바르지 않습니다: {0}` |
| `Write` | `{SettingsError}` |

`saved_devices_save` passes `chrono::Utc::now()` as `now`.

### 3.4 Registration

- `app/src-tauri/src/commands/mod.rs`: `pub mod saved_devices;`
- `app/src-tauri/src/lib.rs` `generate_handler!`: add `commands::saved_devices::saved_devices_load`,
  `commands::saved_devices::saved_devices_save`, `commands::saved_devices::saved_devices_clear`
  (alphabetically after `commands::power::*`, before `commands::diagnostics::traffic_*`).
- `app/src-tauri/src/state.rs`: field + init (§2.6).

### 3.5 Rust unit tests

`acc-core/src/saved_devices.rs` `#[cfg(test)]` with `tempfile::tempdir()`:

1. `load_missing_file_is_none`
2. `save_then_load_round_trips_sorted_with_version_and_saved_at`
3. `save_omits_note_key_when_none` (assert on the JSON text)
4. `save_leaves_no_tmp_file_behind`
5. `save_replaces_existing_file_atomically` (write v-a, write v-b, load == v-b)
6. `load_corrupt_json_is_corrupt_error` (file contains `{not json`)
7. `load_newer_version_is_unsupported_version_error`
8. `validate_rejects_duplicate_ids` / `validate_rejects_id_zero_and_256`
9. `validate_fills_empty_name_with_device_id`
10. `clear_removes_file_and_is_idempotent`

`settings.rs`: `write_json_atomic_creates_parent_and_file`.

`commands/device.rs` `#[cfg(test)]`: `scan_log_phase_serializes_lowercase`
(`serde_json::to_string(&ScanLogPhase::Timeout).unwrap() == "\"timeout\""`) — the only thing the
frontend depends on and the only part testable without an `AppHandle`.

`commands/saved_devices.rs` `#[cfg(test)]`: `error_messages_are_korean_and_distinct` for the
mapping table above (pure `fn map_error(SavedDevicesError) -> String`).

---

## 4. Frontend

### 4.1 IPC layer

`app/src/ipc/events.ts`:

```ts
/** Emitted twice per id by `device_scan` — see `ScanDialog`'s log. */
export const DEVICE_SCAN_LOG_EVENT = "device://scan-log";
```

`app/src/ipc/device.ts` — add one function, leave `devicePing` alone:

```ts
/**
 * `device_ping` without the toast wrapper — the missing-device retry (`lib/missingDevicesRetry.ts`)
 * pings up to 3 × N ids and reports the outcome in its own banner, so a per-ping toast would be
 * noise. Same precedent as `deviceGetVersion`.
 */
export function devicePingSilent(deviceId: number): Promise<DeviceDto | null> {
  return invoke<DeviceDto | null>("device_ping", { deviceId });
}
```

New `app/src/ipc/savedDevices.ts`:

```ts
export function savedDevicesLoad(): Promise<SavedDeviceListDto | null>;          // plain invoke
export function savedDevicesSave(devices: SavedDeviceDto[]): Promise<SavedDeviceListDto>; // invokeWithToast
export function savedDevicesClear(): Promise<void>;                               // invokeWithToast
```

Generated: `app/src/ipc/{ScanLogPhase,ScanLogPayload,SavedDeviceDto,SavedDeviceListDto}.ts`.

### 4.2 Stores

**`stores/deviceStore.ts` — extend, do not restructure.** New state and actions:

```ts
export interface ScanLogEntry {
  at: number;                       // Date.now() when the line was appended
  id: number | null;                // null for scan-level lines (started / completed / failed)
  phase: ScanLogPhase | "started" | "completed" | "failed";
  message: string;                  // device name / error text / ""
  elapsedMs: number;
}
export type ScanTrigger = "boot" | "manual";
export interface LastScan {
  seq: number;                      // increments on every completion (success or failure)
  startId: number; endId: number;
  trigger: ScanTrigger;
  completedAt: number;
  failed: boolean;
}

scanLog: ScanLogEntry[];            // cleared at scan start, capped at SCAN_LOG_MAX = 1000
lastScan: LastScan | null;
appendScanLog: (entry: Omit<ScanLogEntry, "at">) => void;
/**
 * A device the missing-device retry recovered — appended to `devices`/`order` (sorted by id) and
 * stamped in `lastSeenAt`. Unlike `applyDeviceStatus` this *adds* an id the grid does not show.
 */
addFoundDevice: (device: DeviceDto) => void;
scan: (startId: number, endId: number, trigger?: ScanTrigger) => Promise<void>; // default "manual"
```

`scan()` changes: set `scanLog: []` + append `started` at start; on success append `completed`
(`message` = found count as string, `elapsedMs` = total wall time); on failure append `failed`
with the error message; in `finally` set `lastScan` (seq+1) alongside `isScanning: false`.
`useLastPortAutoConnect.ts` passes `"boot"` as the third argument (its test asserts on the ipc
mock `deviceScan(1, 10)`, which is unaffected).

**New `stores/savedDevicesStore.ts`:**

```ts
interface SavedDevicesState {
  list: SavedDeviceListDto | null;   // null = no file (or not loaded yet)
  loaded: boolean;
  loadError: string | null;          // §2.5
  saving: boolean;
  load: () => Promise<void>;
  /** 검색 결과를 저장 목록으로 저장 — ids/names from the grid; notes for ids already saved are kept. */
  saveFromScan: (devices: DeviceDto[]) => Promise<void>;
  /** Editor submit. */
  saveEdited: (devices: SavedDeviceDto[]) => Promise<void>;
  clear: () => Promise<void>;
}
```

`load` is called once from `DashboardPage` mount (`useEffect`, guarded by `loaded`). `saveFromScan`
and `saveEdited` toast `SavedDevices_Toast_Saved` (`저장 목록을 저장했습니다 ({{count}}대)`) on
success via `useToastStore`; IPC failures are already toasted by `invokeWithToast`.

**New `stores/missingDevicesStore.ts`** — a plain mirror of the retry controller's state (§5) so
the banner and placeholder cards can subscribe:

```ts
interface MissingDevicesState extends RetryState {   // RetryState from lib/missingDevicesRetry.ts
  handledScanSeq: number;                             // last deviceStore.lastScan.seq compared
  setState: (next: RetryState) => void;
  reset: () => void;
}
```

### 4.3 Merged dashboard view model — `app/src/lib/deviceMerge.ts` (pure)

```ts
export type DeviceSource = "saved" | "scan" | "both";
export interface MergedDevice {
  id: number;
  source: DeviceSource;
  device: DeviceDto | null;        // null ⇔ source === "saved" (missing)
  saved: SavedDeviceDto | null;    // null ⇔ source === "scan" (extra)
}
export interface MergeSummary {
  savedCount: number; scannedCount: number; bothCount: number;
  missingIds: number[];            // saved, not found
  extraIds: number[];              // found, not saved
  outOfRangeIds: number[];         // subset of missingIds outside the last scan range (§7)
}
export function mergeDashboardDevices(
  saved: SavedDeviceDto[] | null,
  devices: Record<number, DeviceDto>,
  order: number[],
): MergedDevice[];                 // sorted by id ascending; saved === null ⇒ every row is "scan"
export function summarizeMerge(rows: MergedDevice[], range: { startId: number; endId: number } | null): MergeSummary;
```

`DashboardPage` computes `rows = useMemo(() => mergeDashboardDevices(...))` and renders `DeviceCard`
for rows with `device`, `MissingDeviceCard` for rows without. `deviceStore.order` is not touched.

### 4.4 Components (all under `app/src/routes/dashboard/` unless noted)

**`ScanDialog.tsx`** — `({ open, onOpenChange }: DialogProps-like)`. Owns `startId/endId`
(seeded from `getAppSettings()` once, the effect moved out of `DashboardPage`), `closeOnComplete`
(from `scanDialogPrefs.ts`). Layout top to bottom:

1. `DialogHeader` / `DialogTitle` = `t("ScanDialog_Title")`.
2. Range row: the two `Input type="number"` with labels `ScanDialog_StartId` / `ScanDialog_EndId`
   (disabled while `isScanning`), `Button` `ScanDialog_StartScan` (disabled while `isScanning`).
3. `Progress value={scanProgress?.progress ?? 0}` + a `<span data-testid="scan-percent">` reading
   `t("ScanDialog_ProgressText", { percent: Math.round(progress), scanned, total })`. Rendered
   whenever `scanProgress` is non-null (so the last scan's 100% stays visible after completion).
4. Log: `<div role="log" aria-live="polite" className="h-48 overflow-y-auto font-mono text-xs">`
   mapping `scanLog` through `formatScanLogLine(entry, t)` (a small helper in `scanLogFormat.ts`
   next to the dialog: `HH:mm:ss` from `entry.at`, then the phase-keyed sentence, §4.6). Auto-scrolls
   to the bottom on append via a `ref` + `scrollTop = scrollHeight` effect.
5. Footer: `<label><input type="checkbox" checked={closeOnComplete} …/> {t("ScanDialog_CloseOnComplete")}</label>`
   on the left; `Button variant="outline"` `ScanDialog_Close` on the right. `닫기` stays enabled
   during a scan (the scan continues in the store).

Auto-close: a `useEffect` on `[open, isScanning, lastScan?.seq]` — when the dialog is open, a
`seq` newer than the one at `검색 시작` arrives, `lastScan.failed === false` and `closeOnComplete`
is true → `onOpenChange(false)`. A failed scan never auto-closes (the `failed` log line is the error
UI the legacy dialog lacked). The `seq` at start is kept in a `useRef` set inside `handleStart`.

**`scanDialogPrefs.ts`** (same shape as `shell/apiKeyPromptSkip.ts`):

```ts
export const SCAN_DIALOG_CLOSE_ON_COMPLETE_KEY = "acc:scanDialogCloseOnComplete";
export function readCloseOnComplete(): boolean;          // absent / unparsable → true
export function writeCloseOnComplete(value: boolean): void;
```

**`DashboardPage.tsx`** changes:

- Header row: `h1`, the `장치 검색` button (opens `ScanDialog`; disabled while `isScanning`), a
  `Button variant="outline"` `SavedDevices_SaveFromScan` (disabled unless `order.length > 0 && !isScanning`),
  a `Button variant="outline"` `SavedDevices_Edit` (opens `SavedDevicesEditor`). The inline range
  inputs move into the dialog.
- Second listener next to the existing `DEVICE_SCAN_PROGRESS_EVENT` one: `listen<ScanLogPayload>(DEVICE_SCAN_LOG_EVENT, e => appendScanLog({...}))`.
- `useMissingDevicesRetry()` (§5.4) mounted here.
- `<DeviceSourceSummary summary={summary} />` under the header when `savedDevicesStore.list` is
  non-null; `<MissingDevicesBanner />` when `summary.missingIds.length > 0`; a one-line
  `loadError` notice (`SavedDevices_LoadError` + button `SavedDevices_Edit`) when set.
- Grid renders `rows` (§4.3). Inline `Progress` while scanning and the skeleton cards stay as they are.

**`DeviceCard.tsx`** — one new optional prop `source?: Exclude<DeviceSource, "saved">`. When
present, a `<span data-testid="device-source-badge">` next to the padded id reads
`DeviceCard_Source_Both` / `DeviceCard_Source_Scan`. Nothing else changes (the `data-device-card`
attribute and the pointer-free root stay).

**`MissingDeviceCard.tsx`** — `({ saved, retry }: { saved: SavedDeviceDto; retry: RetryState })`.
A dashed-border `<article data-testid="missing-device-card">` **without** `data-device-card` (so
`shell/useSpacePlayPause.ts`'s `closest("[data-device-card]")` never targets a placeholder):
saved name, padded id, badge `DeviceCard_Source_Saved`, status word `DeviceCard_Status_NoResponse`,
optional `saved.note`, and a retry line when the id is in `retry.missingIds`:
`MissingDevices_RetryWaiting` (`재시도 {{attempt}}/{{max}} — {{seconds}}초 후`) /
`MissingDevices_RetryPinging` / `MissingDevices_RetryExhausted`.

**`MissingDevicesBanner.tsx`** — `role="status"`, caution colours (`--conn-caution-fg`), text
`MissingDevices_Banner` with `ids` as `intToPaddedId` joined by `", "`; second line = retry state
(same three keys as the card) or `MissingDevices_OutOfRange` when `outOfRangeIds` is non-empty.

**`DeviceSourceSummary.tsx`** — one muted line, `Dashboard_SourceSummary` with the five counts.

**`SavedDevicesEditor.tsx`** — `Dialog` titled `SavedDevices_EditorTitle`. Local draft
`rows: SavedDeviceDto[]` seeded from `savedDevicesStore.list?.devices ?? []` each time it opens.
A table with `Input type="number"` (id, 1–255), `Input` (name), `Input` (note), a `ghost` delete
button per row; below: `SavedDevices_AddRow`, `SavedDevices_FillFromScan` (replaces the draft with
the grid's ids/names, keeping notes for matching ids). Client-side validation mirrors §2.2
(duplicate / out-of-range ids disable `저장` and show `SavedDevices_Invalid_DuplicateId` /
`SavedDevices_Invalid_IdRange` under the table). Footer: `SavedDevices_Delete` (`danger`, calls
`clear()` on one click and closes the editor; the success toast carries `SavedDevices_Undo` for 10 s,
which re-saves the cleared list — q10-c5-4 replaced the earlier two-click confirm), `ScanDialog_Close`, `SavedDevices_Save` (`saveEdited(rows)` then close).

### 4.5 Boot hook

`shell/useLastPortAutoConnect.ts`: `scan(settings.scanStartId, settings.scanEndId, "boot")`. No
other change — the compare/retry is driven by `lastScan.seq`, not by this hook.

### 4.6 i18n keys (add to both `ko.json` and `en.json`; `i18n.test.tsx` enforces parity)

| Key | ko | en |
|---|---|---|
| `ScanDialog_CloseOnComplete` | 완료 시 닫기 | Close on completion |
| `ScanDialog_ProgressText` | {{percent}}% ({{scanned}}/{{total}}) | {{percent}}% ({{scanned}}/{{total}}) |
| `ScanDialog_Log_Started` | 검색 시작: ID {{startId}}–{{endId}} | Scan started: ID {{startId}}–{{endId}} |
| `ScanDialog_Log_Probing` | ID {{id}} 조회 중… | ID {{id}} probing… |
| `ScanDialog_Log_Found` | ID {{id}} 발견 — {{name}} ({{elapsedMs}} ms) | ID {{id}} found — {{name}} ({{elapsedMs}} ms) |
| `ScanDialog_Log_Timeout` | ID {{id}} 응답 없음 ({{elapsedMs}} ms) | ID {{id}} no response ({{elapsedMs}} ms) |
| `ScanDialog_Log_Error` | ID {{id}} 오류 — {{message}} | ID {{id}} error — {{message}} |
| `ScanDialog_Log_Completed` | 검색 완료: {{found}}대 발견 ({{elapsedMs}} ms) | Scan complete: {{found}} found ({{elapsedMs}} ms) |
| `ScanDialog_Log_Failed` | 검색 실패: {{message}} | Scan failed: {{message}} |
| `ScanDialog_Log_RetryFound` | ID {{id}} 재시도 {{attempt}}회차에서 발견 | ID {{id}} found on retry {{attempt}} |
| `ScanDialog_Log_RetryMissed` | ID {{id}} 재시도 {{attempt}}회차 응답 없음 | ID {{id}} no response on retry {{attempt}} |
| `SavedDevices_SaveFromScan` | 검색 결과를 저장 목록으로 저장 | Save scan result as device list |
| `SavedDevices_Edit` | 저장 목록 편집 | Edit saved list |
| `SavedDevices_EditorTitle` | 저장 장치 목록 편집 | Edit saved device list |
| `SavedDevices_Col_Id` | ID | ID |
| `SavedDevices_Col_Name` | 이름 | Name |
| `SavedDevices_Col_Note` | 메모 | Note |
| `SavedDevices_AddRow` | 행 추가 | Add row |
| `SavedDevices_RemoveRow` | 삭제 | Remove |
| `SavedDevices_FillFromScan` | 검색 결과로 채우기 | Fill from scan |
| `SavedDevices_Save` | 저장 | Save |
| `SavedDevices_Delete` | 저장 목록 모두 지우기 | Clear saved list |
| `SavedDevices_Empty` | 저장된 장치가 없습니다 | No saved devices |
| `SavedDevices_Invalid_DuplicateId` | 중복된 ID가 있습니다: {{ids}} | Duplicate ids: {{ids}} |
| `SavedDevices_Invalid_IdRange` | ID는 1–255 사이여야 합니다 | Ids must be between 1 and 255 |
| `SavedDevices_Toast_Saved` | 저장 목록을 저장했습니다 ({{count}}대) | Saved device list ({{count}}) |
| `SavedDevices_Toast_Cleared` | 저장 목록을 삭제했습니다 | Saved device list deleted |
| `SavedDevices_LoadError` | 저장 목록을 읽을 수 없습니다: {{message}} | Could not read the saved list: {{message}} |
| `SavedDevices_SavedAt` | 저장 시각 {{savedAt}} | Saved at {{savedAt}} |
| `DeviceCard_Source_Both` | 저장+검색 | Saved+Scan |
| `DeviceCard_Source_Scan` | 검색 | Scan |
| `DeviceCard_Source_Saved` | 저장 목록 | Saved |
| `Dashboard_SourceSummary` | 저장 {{saved}} · 검색 {{scanned}} · 일치 {{both}} · 누락 {{missing}} · 추가 {{extra}} | Saved {{saved}} · Scanned {{scanned}} · Both {{both}} · Missing {{missing}} · Extra {{extra}} |
| `MissingDevices_Banner` | 저장된 장치 {{count}}대가 검색되지 않았습니다 (ID {{ids}}) | {{count}} saved device(s) not found (ID {{ids}}) |
| `MissingDevices_OutOfRange` | 검색 범위 밖 ID: {{ids}} | Outside the scan range: {{ids}} |
| `MissingDevices_RetryWaiting` | 재시도 {{attempt}}/{{max}} — {{seconds}}초 후 | Retry {{attempt}}/{{max}} in {{seconds}}s |
| `MissingDevices_RetryPinging` | 재시도 {{attempt}}/{{max}} — 조회 중… | Retry {{attempt}}/{{max}} — pinging… |
| `MissingDevices_RetryExhausted` | 재시도 종료 — {{count}}대 미발견 | Retries exhausted — {{count}} still missing |
| `MissingDevices_RetryAllFound` | 누락 장치를 모두 찾았습니다 | All missing devices found |
| `MissingDevices_RetryCancelled` | 재시도 취소됨 | Retry cancelled |

Existing keys reused: `ScanDialog_Title`, `ScanDialog_StartId`, `ScanDialog_EndId`,
`ScanDialog_StartScan`, `ScanDialog_Close`, `Dashboard_Scan.Label`, `DeviceCard_Status_NoResponse`.

---

## 5. Startup compare + retry state machine

### 5.1 Pure module — `app/src/lib/missingDevicesRetry.ts`

No React, no Zustand, no Tauri import. Timers and ping are injected so vitest fake timers and mocks
drive it.

```ts
export const RETRY_INTERVAL_MS = 10_000;
export const RETRY_MAX_ATTEMPTS = 3;

export type RetryPhase = "idle" | "waiting" | "pinging" | "done";
export type RetryOutcome = "all-found" | "exhausted" | "cancelled";

export interface RetryState {
  phase: RetryPhase;
  missingIds: number[];        // still missing, ascending
  attempt: number;             // 0 while idle; 1..=RETRY_MAX_ATTEMPTS once started
  maxAttempts: number;
  nextAttemptAt: number | null;// deps.now() + RETRY_INTERVAL_MS while waiting, else null
  outcome: RetryOutcome | null;
}

export interface RetryDeps {
  ping: (id: number) => Promise<DeviceDto | null>;   // devicePingSilent; a rejection counts as "not found"
  isScanning: () => boolean;                          // deviceStore.getState().isScanning
  onFound: (device: DeviceDto) => void;               // deviceStore.addFoundDevice
  onLog: (entry: { id: number; found: boolean; attempt: number }) => void; // → appendScanLog Retry* lines
  onChange: (state: RetryState) => void;              // → missingDevicesStore.setState
  now: () => number;                                  // Date.now
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
}

export interface MissingDevicesRetry {
  start(missingIds: number[]): void;   // no-op if empty; cancels + restarts if already running
  cancel(): void;                      // idempotent
  getState(): RetryState;
}

export function createMissingDevicesRetry(deps: RetryDeps): MissingDevicesRetry;
export const initialRetryState: RetryState;
```

### 5.2 States and transitions

```
idle ──start(ids)──▶ waiting(attempt=1, timer=10s)
waiting ──timer fires──▶ (isScanning() ? done(cancelled) : pinging)
pinging ──round finished──▶ missingIds empty            → done(all-found)
                            attempt < max               → waiting(attempt+1, timer=10s)
                            attempt == max              → done(exhausted)
any ──cancel()──▶ done(cancelled)        (clears the timer; bumps the generation)
done ──start(ids)──▶ waiting(attempt=1)  (a new scan completion restarts the cycle)
```

Round semantics (`pinging`):

- Ping the missing ids **sequentially**, ascending. Sequential, not `Promise.all`: every
  `device_ping` borrows the one `live_serial` lock anyway, and sequential pings keep the retry
  from queueing N waiters behind a manual scan.
- Before each individual ping re-check `isScanning()`; if a scan started, abort the round →
  `done(cancelled)`. (The hook also calls `cancel()` as soon as `isScanning` flips, so this is a
  belt-and-braces guard for the window between the flip and the hook's subscription callback.)
- `ping` resolves `DeviceDto` → `onFound(dto)`, remove id, `onLog({found: true})`. Resolves `null`
  or rejects → keep id, `onLog({found: false})`.
- Each `start`/`cancel` increments a `generation` counter captured by the running round; a ping
  that resolves after the generation moved on is ignored (no `onFound`, no state write).
- `onChange` is called after every state write with a fresh object (never mutated in place).

Timing: first attempt fires 10 s **after the scan completed** (the scan itself just pinged these
ids), then 10 s between rounds; worst case 30 s + 3 × ping time.

### 5.3 Why 10 s after the scan, not immediately

A device that was mid-reboot or whose radio was re-associating during the scan is the case this
targets; an immediate re-ping would just repeat the timeout. Attempt 1 at +10 s matches the
`10-second intervals` requirement literally (three attempts at +10, +20, +30 s).

### 5.4 Hook — `app/src/routes/dashboard/useMissingDevicesRetry.ts`

Mounted once by `DashboardPage` (the dashboard is the index route, so it is mounted when the boot
scan completes; see §7 for the navigate-away case).

```ts
export function useMissingDevicesRetry(): void
```

Inside one `useEffect([], …)`:

1. Build the controller with real deps (`devicePingSilent`, `Date.now`, `window.setTimeout`,
   store actions). Keep it in a `useRef`.
2. `useDeviceStore.subscribe((state, prev) => …)`:
   - `prev.isScanning === false && state.isScanning === true` → `retry.cancel()`.
   - `state.lastScan && state.lastScan.seq !== prev.lastScan?.seq` (a scan completed) and
     `state.lastScan.seq > missingDevicesStore.handledScanSeq` → run **compare** (below).
3. `useConnectionStore.subscribe`: `connected` true → false → `retry.cancel()`.
4. Cleanup: `retry.cancel()` + both unsubscribes.
5. On mount, if `deviceStore.lastScan` exists and its `seq > handledScanSeq` (the dashboard was
   remounted after a scan finished elsewhere), run compare once.

**Compare** (`lib/deviceMerge.ts` + the report stub), skipped when `lastScan.failed`:

```ts
const saved = useSavedDevicesStore.getState().list?.devices ?? null;
if (!saved) return;                                  // no saved list → nothing to compare
const summary = summarizeMerge(mergeDashboardDevices(saved, devices, order), { startId, endId });
useMissingDevicesStore.getState().setHandledScanSeq(lastScan.seq);
if (summary.missingIds.length === 0) { retry.cancel(); missingDevicesStore.reset(); return; }
void reportMissingDevices({ …§6… });                 // TODO stub; never awaited for UI
retry.start(summary.missingIds);
```

The saved list is loaded by `DashboardPage` on mount; if the boot scan completes before the load
resolves, `savedDevicesStore.load()` resolving triggers the same compare (subscribe to
`savedDevicesStore.loaded` flipping to true and run compare if `lastScan.seq > handledScanSeq`).
Covered by test §8.2-8.

### 5.5 Virtual mode and manual scans

Nothing special: both finish through `deviceStore.scan`'s `finally`, bump `lastScan.seq` and reach
the same compare. In virtual mode `devicePingSilent` goes through `live_service`'s on-demand virtual
session exactly like `device_scan` does.

---

## 6. Server-report hook (TODO stub)

New file `app/src/lib/missingDevicesReport.ts`:

```ts
import type { ScanTrigger } from "@/stores/deviceStore";

export interface MissingDevicesReport {
  /** ISO 8601 UTC, when the compare ran. */
  reportedAt: string;
  scanTrigger: ScanTrigger;
  scanRange: { startId: number; endId: number };
  savedIds: number[];
  foundIds: number[];
  missingIds: number[];
  outOfRangeIds: number[];
}

/**
 * Report "the scan did not find these saved devices" to the backend.
 *
 * TODO(server-report): wire to the backend once the endpoint exists — expected to become a
 * `commands/backend.rs` command (the Rust side owns the API key and `BackendServerCatalogClient`),
 * invoked via `ipc/backend.ts`. Until then this records nothing and never touches the network.
 * Keep the signature; the caller (`useMissingDevicesRetry`) already builds the full payload.
 */
export async function reportMissingDevices(report: MissingDevicesReport): Promise<void> {
  void report;
}
```

Called exactly once per compare that has a non-empty `missingIds` (not again after retries). Tests
mock it with `vi.mock("@/lib/missingDevicesReport")` and assert the payload.

---

## 7. Edge cases

| Case | Behaviour |
|---|---|
| Scan fails (`device_scan` rejects, e.g. real mode without a port) | Log gets `failed`; dialog does **not** auto-close; `lastScan.failed = true`; compare/retry skipped. |
| `닫기` during a scan | Dialog closes, scan continues, inline dashboard `Progress` still shows it, log keeps filling; reopening shows the full log. |
| Boot scan (dialog never opened) | Log accumulates in the store; opening the dialog later shows it and the 100% line. |
| Reversed range (`end < start`) | Unchanged: `device_scan` scans nothing, one `started` + one `completed: 0` log line. |
| Saved id outside the scan range | Counted in `missingIds` **and** `outOfRangeIds`; the banner adds `MissingDevices_OutOfRange`; the retry still pings it (a ping is cheap and finding it is the desired outcome). |
| Device recovered by retry | `addFoundDevice` puts it on the grid (badge flips to `저장+검색`). **Known limitation:** the Rust `device_roster` (status polling + dashboard sync) only learns about it at the next scan, so its card does not receive `device://status-changed` until then. Fable addition F5 closes this. |
| Manual scan during retry | Hook cancels the retry on `isScanning` → true; in-flight ping result ignored (generation); the new scan's completion starts a fresh compare. No port overlap: the one in-flight `device_ping` finishes before `device_scan` acquires `live_serial`. |
| Disconnect during retry | Cancelled; banner shows `MissingDevices_RetryCancelled`. Reconnect does not auto-retry (a boot or manual scan will). |
| Navigate away from the dashboard mid-retry | Hook unmount cancels (requirement). Returning runs the mount-time compare only if a newer scan completed meanwhile. |
| Dashboard not mounted when the boot scan finishes (user went to Settings within seconds of launch) | Mount-time compare (§5.4 step 5) runs when they come back; `handledScanSeq` prevents double handling. |
| No saved list | No badges, no summary, no banner, no retry. Dashboard looks like today. |
| Saved list exists but scan finds extra devices | Those cards carry `검색` badge; `extra` count in the summary; never auto-saved. |
| Corrupt / newer-version file | `loadError` notice with an `저장 목록 편집` button; editor opens empty; saving overwrites. |
| Editor: duplicate ids / id 0 / id 256 | `저장` disabled with the specific message; Rust re-validates and rejects anyway. |
| Editor `저장 목록 모두 지우기` | One click, then 되돌리기 on the toast restores it; file removed; store `list = null`; banner/badges vanish. |
| `saveFromScan` while a list exists | Overwrites ids/names from the grid; notes preserved for ids present in both. |
| Scan-log volume | ≤ 2 × 255 lines per scan; store capped at 1000 (oldest dropped). |
| Escape key with the scan dialog open | `Dialog` closes it; `StopAllButton`'s global Escape handler already defers to any `[role="dialog"]`. |
| `MissingDeviceCard` and Space play/pause | No `data-device-card` attribute, so `useSpacePlayPause` ignores placeholders. |
| `stopAll` / status polling | Iterate `deviceStore.order` which never contains placeholders. |

---

## 8. Tests

Baseline: 655 vitest tests pass today. Existing tests are modified only where the UI they assert
on moves (listed explicitly); none are deleted. Safety tests (`PowerTab`, `SlideToUnlock`,
`deviceDetailStore.files/power`, `files.rs`, `power.rs`) are untouched.

### 8.1 Rust (`cargo test` in `app/src-tauri`)

§3.5 — 10 in `acc_core::saved_devices`, 1 in `settings.rs`, 1 in `commands/device.rs`, 1 in
`commands/saved_devices.rs`.

### 8.2 Vitest

Stage A:

1. `routes/dashboard/scanDialogPrefs.test.ts` — default true when absent; round trip; garbage → true.
2. `routes/dashboard/scanLogFormat.test.ts` — one case per phase, Korean strings.
3. `stores/deviceStore.test.ts` (extend) — `scan` clears the log and appends `started`/`completed`;
   failure appends `failed` and sets `lastScan.failed`; `lastScan.seq` increments on both; `appendScanLog`
   caps at 1000; `trigger` defaults to `"manual"`.
4. `routes/dashboard/ScanDialog.test.tsx` — renders range + checkbox checked by default; `%` text
   from `scanProgress` (`{ scanned: 3, total: 10, progress: 30 }` → `30% (3/10)`); log lines from
   store entries; auto-closes on a successful completion when checked; stays open when unchecked;
   stays open on failure; checkbox persists to `localStorage`.
5. `routes/dashboard/DashboardPage.test.tsx` (modify) — `seeds the start/end id inputs…` now clicks
   `장치 검색` first, then asserts the inputs inside the dialog; `starts a scan from the inline…`
   becomes "opens the dialog and starts a scan from `검색 시작`"; new: `device://scan-log` listener
   appends to the store (mock `@tauri-apps/api/event` like `useDeviceStatusEvents.test.ts`).

Stage B:

6. `lib/deviceMerge.test.ts` — both/scan/saved classification; ascending order; `saved === null` ⇒
   all `scan`; `summarizeMerge` counts, `outOfRangeIds` with and without a range.
7. `lib/missingDevicesRetry.test.ts` (`vi.useFakeTimers()`, injected `setTimeout` = `globalThis.setTimeout`)
   — start → waiting with `nextAttemptAt = now + 10000`; no ping before 10 s; round pings
   sequentially in ascending order; found id removed + `onFound`; all found → `all-found` and no
   further timer; three misses → `exhausted` after exactly 3 rounds (ping called 3 × N times);
   `cancel()` clears the timer; `isScanning()` true at fire → `cancelled`; late resolution after
   cancel ignored; rejection counted as miss; `start([])` no-op; `start` while running restarts
   at attempt 1.
8. `routes/dashboard/useMissingDevicesRetry.test.tsx` (mock `@/ipc/device`, `@/lib/missingDevicesReport`,
   fake timers) — scan completion with a saved list and a missing id → report called once with the
   payload and `missingDevicesStore.phase === "waiting"`; no saved list → nothing; `isScanning`
   flip → cancelled; disconnect → cancelled; unmount → cancelled; saved list loading after the scan
   → compare runs; same `seq` handled once across remount.
9. `stores/savedDevicesStore.test.ts` (mock `@/ipc/savedDevices`) — `load` null / list / error →
   `loadError`; `saveFromScan` keeps notes for existing ids and toasts; `clear` nulls the list.
10. `ipc/savedDevices.toast.test.ts` — `save`/`clear` toast on rejection, `load` does not (same
    shape as `ipc/device.toast.test.ts`).
11. `routes/dashboard/DeviceCard.test.tsx` (extend) — badge text for `source="both"` / `"scan"`,
    none when absent.
12. `routes/dashboard/MissingDeviceCard.test.tsx` — name, padded id, `저장 목록` badge, retry line,
    no `data-device-card`.
13. `routes/dashboard/MissingDevicesBanner.test.tsx` — ids text, three retry states, out-of-range line.
14. `routes/dashboard/SavedDevicesEditor.test.tsx` — seeds from store; add/remove row; duplicate id
    disables save with message; fill-from-scan keeps notes; save calls `saveEdited` with normalized
    rows; two-click delete.
15. `routes/dashboard/DashboardPage.test.tsx` (extend) — placeholder cards for missing ids;
    summary line; banner presence; `loadError` notice.
16. `shell/useLastPortAutoConnect.test.tsx` — unchanged (asserts the ipc mock).
17. `i18n/i18n.test.tsx` — unchanged; parity test covers the new keys automatically.

Stage C adds one small test file per Fable addition (§10).

---

## 9. Implementation stages

Each stage is one implementer run; each lists every file it touches. Run `pnpm typecheck`,
`pnpm lint`, `pnpm test` (app/) and `cargo test` (app/src-tauri) at the end of each stage.
Reminder from `AGENTS.md` §5: all three stages land on `feature/scan-saved-devices`, merged to
`develop` when done.

### Stage A — 작업1 (scan dialog)

Rust:
- `app/src-tauri/src/events.rs` — `DEVICE_SCAN_LOG`.
- `app/src-tauri/src/commands/device.rs` — `ScanLogPhase`, `ScanLogPayload`, `scan_log`, loop
  changes in `device_scan`, `use std::time::Instant`, one test.
- Generated: `app/src/ipc/ScanLogPhase.ts`, `app/src/ipc/ScanLogPayload.ts`.

Frontend:
- `app/src/ipc/events.ts` — `DEVICE_SCAN_LOG_EVENT`.
- `app/src/stores/deviceStore.ts` — `ScanLogEntry`, `ScanTrigger`, `LastScan`, `scanLog`,
  `lastScan`, `appendScanLog`, `scan(…, trigger)`.
- `app/src/shell/useLastPortAutoConnect.ts` — pass `"boot"`.
- `app/src/routes/dashboard/scanDialogPrefs.ts` (new).
- `app/src/routes/dashboard/scanLogFormat.ts` (new).
- `app/src/routes/dashboard/ScanDialog.tsx` (new).
- `app/src/routes/dashboard/DashboardPage.tsx` — open dialog from the Scan button, remove inline
  range inputs and the settings-seeding effect (moved into the dialog), add the scan-log listener.
- `app/src/i18n/ko.json`, `app/src/i18n/en.json` — the `ScanDialog_*` keys of §4.6 (not the
  `Retry*` log keys yet).
- Tests: `scanDialogPrefs.test.ts`, `scanLogFormat.test.ts`, `ScanDialog.test.tsx`,
  `deviceStore.test.ts` (extend), `DashboardPage.test.tsx` (modify two, add one).

Done when: a manual scan shows per-ID lines, `%`, auto-closes when checked; the boot scan's log is
visible on opening the dialog afterwards; `pnpm test` ≥ 655 + new, all green.

### Stage B — 작업2 core (saved list, merge, compare, retry, report stub)

Rust:
- `app/src-tauri/crates/acc-core/src/paths.rs` — constant + `saved_devices_file()`.
- `app/src-tauri/crates/acc-core/src/settings.rs` — `write_json_atomic` + test.
- `app/src-tauri/crates/acc-core/src/saved_devices.rs` (new) + `lib.rs` `pub mod`.
- `app/src-tauri/src/state.rs` — `saved_devices_file`.
- `app/src-tauri/src/commands/saved_devices.rs` (new), `commands/mod.rs`, `lib.rs` registration.
- Generated: `app/src/ipc/SavedDeviceDto.ts`, `app/src/ipc/SavedDeviceListDto.ts`.

Frontend:
- `app/src/ipc/device.ts` — `devicePingSilent`.
- `app/src/ipc/savedDevices.ts` (new).
- `app/src/stores/deviceStore.ts` — `addFoundDevice`.
- `app/src/stores/savedDevicesStore.ts` (new).
- `app/src/stores/missingDevicesStore.ts` (new).
- `app/src/lib/deviceMerge.ts` (new).
- `app/src/lib/missingDevicesRetry.ts` (new).
- `app/src/lib/missingDevicesReport.ts` (new, stub).
- `app/src/routes/dashboard/useMissingDevicesRetry.ts` (new).
- `app/src/routes/dashboard/DeviceCard.tsx` — `source` prop + badge.
- `app/src/routes/dashboard/MissingDeviceCard.tsx` (new).
- `app/src/routes/dashboard/MissingDevicesBanner.tsx` (new).
- `app/src/routes/dashboard/DeviceSourceSummary.tsx` (new).
- `app/src/routes/dashboard/SavedDevicesEditor.tsx` (new).
- `app/src/routes/dashboard/DashboardPage.tsx` — header buttons, `load()` on mount, merged rows,
  summary, banner, load-error notice, `useMissingDevicesRetry()`.
- `app/src/routes/dashboard/scanLogFormat.ts` — `RetryFound`/`RetryMissed` lines.
- `app/src/i18n/ko.json`, `app/src/i18n/en.json` — remaining keys of §4.6.
- Tests: §8.2 items 6–15.

Done when: saving from the dashboard writes `saved-devices.json`; relaunch with one device
unplugged shows the placeholder card, the banner, three retry rounds 10 s apart, and the report
stub is invoked once; plugging it back in during the retries flips the card to `저장+검색`.

### Stage C — Fable additions (§10)

Each addition is independent; implement in the listed order, skipping any the user declines.

- F1: `app/src/lib/missingDevicesRetry.ts` (`retryNow()`), `missingDevicesStore.ts`,
  `MissingDevicesBanner.tsx`, i18n, `missingDevicesRetry.test.ts` (+2 cases).
- F2: `app/src/routes/dashboard/ScanDialog.tsx`, `scanLogFormat.ts` (`formatScanLogText`),
  i18n, `ScanDialog.test.tsx` (+1).
- F3: `app/src/routes/dashboard/ScanDialog.tsx`, i18n, `ScanDialog.test.tsx` (+1).
- F4: `app/src-tauri/src/commands/saved_devices.rs` (`saved_devices_open_file`), `lib.rs`,
  `app/src/ipc/savedDevices.ts`, `SavedDevicesEditor.tsx`, i18n, `ipc/savedDevices.toast.test.ts` (+1).
- F5: `app/src-tauri/crates/acc-backend/src/dashboard_sync.rs` (`DeviceRoster::upsert`),
  `app/src-tauri/src/commands/device.rs` (`device_roster_adopt`), `lib.rs`, `app/src/ipc/device.ts`,
  `app/src/lib/missingDevicesRetry.ts` (deps.ping swap only at the hook), `useMissingDevicesRetry.ts`,
  `dashboard_sync.rs` test (+1), `useMissingDevicesRetry.test.tsx` (+1).

---

## 10. Fable additions

Each is small, in scope, needs no server networking, and is marked so the user can opt out.

**F1 — Fable addition: `지금 재검색` (retry now) button on the banner.**
`MissingDevicesRetry.retryNow()`: if `waiting`, fire the pending round immediately without
consuming an extra attempt (the timer is cleared and the same `attempt` runs). Disabled while
`pinging`, hidden when `done`. i18n `MissingDevices_RetryNow` = `지금 재검색` / `Retry now`.
Rationale: the operator who just re-seated a cable should not wait up to 10 s to see the result.

**F2 — Fable addition: `로그 복사` (copy log) in the scan dialog footer.**
`formatScanLogText(entries, t): string` joins the rendered lines with `\n`;
`@tauri-apps/plugin-clipboard-manager` (already a dependency) `writeText`. Toast
`ScanDialog_LogCopied` = `로그를 복사했습니다` / `Log copied`. Rationale: the per-ID timings are
exactly what gets pasted into a support chat.

**F3 — Fable addition: `저장 목록 범위로` (range from saved list) in the scan dialog.**
A `ghost` button next to the range inputs, visible only when a saved list exists, sets
`startId = min(saved ids)`, `endId = max(saved ids)`. i18n `ScanDialog_RangeFromSaved`. Rationale:
removes the most likely cause of a false "missing" report — a saved id outside the configured range
(§7).

**F4 — Fable addition: `저장 파일 열기` (open saved-devices.json) in the editor footer.**
Rust `saved_devices_open_file` mirrors `settings_open_file` (creates an empty v1 file if absent,
then `open_path`). i18n `SavedDevices_OpenFile`. Rationale: the operator asked for a way to edit the
file; the in-app editor is primary, but the raw file is one click away for bulk edits, consistent
with the settings page's existing `설정파일 열기`.

**F5 — Fable addition: adopt a retry-recovered device into the Rust roster.**
`DeviceRoster::upsert(device: Device)` in `acc-backend/src/dashboard_sync.rs`; new command
`device_roster_adopt(device_id) -> Result<Option<DeviceDto>, String>` in `commands/device.rs` that
borrows `live_service` exactly as `device_ping` does, pings once, and on `Some` upserts the roster
and calls `polling::ensure_status_polling`. The hook passes `deviceRosterAdopt` instead of
`devicePingSilent` as `deps.ping`; the pure retry module is unchanged. Rationale: closes the §7
limitation — a recovered card otherwise shows a frozen status until the next full scan. Same
single-port borrow, no new serial path; deliberately kept out of Stage B because the user asked
for retries through the existing `device_ping`.
