import { invoke } from "@tauri-apps/api/core";
import { invoke as invokeWithToast } from "./invoke";
import type { DeviceDto } from "./DeviceDto";
import type { DeviceScanResultDto } from "./DeviceScanResultDto";
import type { DeviceVersionDto } from "./DeviceVersionDto";
import type { FileListingDto } from "./FileListingDto";
import type { GetFileDto } from "./GetFileDto";
import type { McuRebootDto } from "./McuRebootDto";
import type { MotorDto } from "./MotorDto";
import type { PowerCtrlDto } from "./PowerCtrlDto";
import type { RelayLockDto } from "./RelayLockDto";
import type { SaveFileDto } from "./SaveFileDto";
import type { VerifyFileDto } from "./VerifyFileDto";

/** `BinaryMotionAction`'s names, as `device_motion_ctrl` expects them. */
export type MotionAction = "Play" | "Stop" | "Pause" | "Seek" | "RepeatPlay";

/** The two `BinaryPowerAction`s the Power tab offers; `Reboot` has no button in the legacy UI. */
export type PowerAction = "On" | "Off";

/** All `invoke()` calls live under `src/ipc/*` — never call `invoke` directly from UI code. */
export function devicePing(deviceId: number): Promise<DeviceDto | null> {
  return invokeWithToast<DeviceDto | null>("device_ping", { deviceId });
}

/** 집계 초기화 — zeroes the PING success counts of one device (`null`: every device). */
export function deviceResetPingStats(deviceId: number | null): Promise<void> {
  return invokeWithToast<void>("device_reset_ping_stats", { deviceId });
}

/** `cancelled: true` when `deviceScanCancel` stopped it early — `devices` are then the ones found so far. */
export function deviceScan(startId: number, endId: number): Promise<DeviceScanResultDto> {
  return invokeWithToast<DeviceScanResultDto>("device_scan", { startId, endId });
}

/**
 * Asks the running `device_scan` to stop before its next ping. Resolves `false` when no scan was
 * running (it may have just finished) — a normal answer, not an error, so no toast wrapper.
 */
export function deviceScanCancel(): Promise<boolean> {
  return invoke<boolean>("device_scan_cancel");
}

/**
 * `device_ping` without the toast wrapper — the missing-device retry
 * (`lib/missingDevicesRetry.ts`) pings up to 3 × N ids and reports the outcome in its own banner,
 * so a per-ping toast would be noise. Same precedent as `deviceGetVersion`.
 */
export function devicePingSilent(deviceId: number): Promise<DeviceDto | null> {
  return invoke<DeviceDto | null>("device_ping", { deviceId });
}

/**
 * `device_ping`, but on success also adopts the device into the Rust roster and restarts status
 * polling — used as the missing-device retry's (`lib/missingDevicesRetry.ts`) `ping` dependency
 * instead of `devicePingSilent`, so a card the retry recovers gets live status updates instead of
 * waiting for the next full scan (`docs/scan-saved-devices-plan.md` §10 F5).
 */
export function deviceRosterAdopt(deviceId: number): Promise<DeviceDto | null> {
  return invoke<DeviceDto | null>("device_roster_adopt", { deviceId });
}

/** `LoadMotorsForDeviceAsync` — GET_MOTORS as a full motor-state snapshot. */
export function deviceGetMotors(deviceId: number): Promise<MotorDto[]> {
  return invoke<MotorDto[]>("device_get_motors", { deviceId });
}

/** `RefreshMotorStateForDeviceAsync` — GET_MOTOR_STATE, merged onto `motors` by the backend. */
export function deviceGetMotorState(deviceId: number, motors: MotorDto[]): Promise<MotorDto[]> {
  return invoke<MotorDto[]>("device_get_motor_state", { deviceId, motors });
}

/**
 * `CMD_GET_VERSION` — the device's firmware version and protocol version, both as
 * `"a.b.c.d"`, and its device-kind byte (`docs/device-version.md`).
 *
 * Plain `invoke`, not the toast wrapper: a board that does not know the opcode refuses every time
 * it is asked, and the header shows that as `—` with the device's sentence in a tooltip rather
 * than as a toast per device visit.
 */
export function deviceGetVersion(deviceId: number): Promise<DeviceVersionDto> {
  return invoke<DeviceVersionDto>("device_get_version", { deviceId });
}

/**
 * `EnsureMotorsPollingState` — (re)starts (or stops, if `allowed && enabled` does not hold) the
 * Rust-side motor-status polling loop. `motors` seeds the loop's merge target with the grid's
 * current snapshot; results come back on `device://motor-state`, not as this call's return
 * value — see `useMotorPolling`.
 */
export function deviceMotorPollingEnsure(
  deviceId: number,
  motors: MotorDto[],
  allowed: boolean,
  enabled: boolean,
  intervalMs: number,
  restart: boolean,
): Promise<void> {
  return invoke<void>("device_motor_polling_ensure", {
    deviceId,
    motors,
    allowed,
    enabled,
    intervalMs,
    restart,
  });
}

/** `StopMotorsPolling`. */
export function deviceMotorPollingStop(): Promise<void> {
  return invoke<void>("device_motor_polling_stop", {});
}

/**
 * `PlayMotionAsync`/`StopMotionAsync`/`PauseMotionAsync`/`RepeatPlayMotionAsync`/
 * `SeekMotionAsync` — fires MOTION_CTRL and returns the re-pinged device in one round trip.
 */
export function deviceMotionCtrl(
  deviceId: number,
  action: MotionAction,
  timeSeconds?: number,
): Promise<DeviceDto | null> {
  return invokeWithToast<DeviceDto | null>("device_motion_ctrl", {
    deviceId,
    action,
    timeSeconds: timeSeconds ?? null,
  });
}

/**
 * `MoveMotorAsync` — MOVE, fire-and-forget; the caller does not wait for a response, matching
 * `SendBinaryCommandAsync`. `position` is the raw value (`motor.Position`, not the angle).
 */
export function deviceMoveMotor(
  deviceId: number,
  motorId: number,
  position: number,
): Promise<void> {
  return invokeWithToast<void>("device_move_motor", { deviceId, motorId, position });
}

/** `LoadFilesForDeviceAsync` — GET_FILES as the flat `parentIndex` listing. */
export function deviceGetFiles(deviceId: number): Promise<FileListingDto> {
  return invokeWithToast<FileListingDto>("device_get_files", { deviceId });
}

/**
 * `LoadFileContentAsync` — GET_FILE plus the truncation check.
 *
 * `deviceFileSize` is the listing's size for `path`; it is the only thing a silently truncated
 * (but `BIN_STATUS_OK`) response can be caught with, so it has to come from `deviceGetFiles`
 * rather than being measured here. The returned `saveToken` is what `deviceSaveFile` demands —
 * `null` whenever the backend blocked saving.
 */
export function deviceGetFile(
  deviceId: number,
  path: string,
  deviceFileSize: number,
): Promise<GetFileDto> {
  return invokeWithToast<GetFileDto>("device_get_file", { deviceId, path, deviceFileSize });
}

/**
 * `SaveFileAsync` — SAVE_FILE, but only for a file this session read intact.
 *
 * The backend refuses a `saveToken` it did not issue for exactly this `(deviceId, path)`, so a
 * frontend that loses track of `isSaveBlocked` still cannot overwrite the device's copy.
 * CRLF normalization and the path/content limit checks also happen there.
 */
export function deviceSaveFile(
  deviceId: number,
  path: string,
  content: string,
  saveToken: string,
): Promise<SaveFileDto> {
  return invokeWithToast<SaveFileDto>("device_save_file", { deviceId, path, content, saveToken });
}

/** `VerifyFileAsync` — VERIFY_FILE against the editor's content; read-only, so no token. */
export function deviceVerifyFile(
  deviceId: number,
  path: string,
  content: string,
): Promise<VerifyFileDto> {
  return invokeWithToast<VerifyFileDto>("device_verify_file", { deviceId, path, content });
}

/**
 * `OnRelayUnlocked` — registers a completed slide-to-unlock and opens the backend's 15s validity
 * window.
 *
 * **안전 로직 — 회귀 금지** (`docs/migration-plan.md` R3). The relay's unlocked state lives in
 * Rust (`commands/power.rs`), not in the store: `devicePowerCtrl` sends nothing to the device
 * without it, so a frontend that mishandles `isRelayUnlocked` still cannot switch the relay.
 */
export function deviceRelayUnlock(deviceId: number): Promise<RelayLockDto> {
  return invokeWithToast<RelayLockDto>("device_relay_unlock", { deviceId });
}

/** `LockRelay` — auto-lock reached, device changed, or the Power tab was left. */
export function deviceRelayLock(deviceId: number): Promise<RelayLockDto> {
  return invokeWithToast<RelayLockDto>("device_relay_lock", { deviceId });
}

/**
 * `SetPowerOnAsync`/`SetPowerOffAsync` — POWER_CTRL plus the re-ping, in one round trip.
 *
 * Refused with `success: false` (and nothing sent to the device) whenever the backend's unlock
 * window is closed, whatever the caller believes about it.
 */
export function devicePowerCtrl(deviceId: number, action: PowerAction): Promise<PowerCtrlDto> {
  return invokeWithToast<PowerCtrlDto>("device_power_ctrl", { deviceId, action });
}

/**
 * CMD_REBOOT `0x08` — restarts the device's own MCU, not its power relay — then waits up to 30s for
 * the device to answer again. Sent once and never again, whatever comes back.
 *
 * Needs the same unlock window as `devicePowerCtrl` and uses it up: one unlock, one reboot.
 * `DEVICE_REBOOT_ACCEPTED_EVENT` says when the wait for the device begins.
 */
export function deviceRebootMcu(deviceId: number): Promise<McuRebootDto> {
  return invokeWithToast<McuRebootDto>("device_reboot_mcu", { deviceId });
}

/** `ClearErrorAsync` — ERROR_CLEAR plus the re-ping. Needs no unlock: it never moves the relay. */
export function deviceErrorClear(deviceId: number): Promise<DeviceDto | null> {
  return invokeWithToast<DeviceDto | null>("device_error_clear", { deviceId });
}

/** Shared Rust stop-all loop; continues past per-device failures. */
export function deviceStopAll(): Promise<{ succeeded: number[]; failed: number[] }> {
  // StopAllButton shows the aggregate result, including a receiver disconnect.
  return invoke("device_stop_all");
}
