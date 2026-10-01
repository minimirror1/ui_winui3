import { invoke } from "@tauri-apps/api/core";
import type { DeviceDto } from "./DeviceDto";
import type { FileListingDto } from "./FileListingDto";
import type { GetFileDto } from "./GetFileDto";
import type { MotorDto } from "./MotorDto";
import type { SaveFileDto } from "./SaveFileDto";
import type { VerifyFileDto } from "./VerifyFileDto";

/** `BinaryMotionAction`'s names, as `device_motion_ctrl` expects them. */
export type MotionAction = "Play" | "Stop" | "Pause" | "Seek" | "RepeatPlay";

/** All `invoke()` calls live under `src/ipc/*` — never call `invoke` directly from UI code. */
export function devicePing(deviceId: number): Promise<DeviceDto | null> {
  return invoke<DeviceDto | null>("device_ping", { deviceId });
}

export function deviceScan(startId: number, endId: number): Promise<DeviceDto[]> {
  return invoke<DeviceDto[]>("device_scan", { startId, endId });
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
 * `PlayMotionAsync`/`StopMotionAsync`/`PauseMotionAsync`/`RepeatPlayMotionAsync`/
 * `SeekMotionAsync` — fires MOTION_CTRL and returns the re-pinged device in one round trip.
 */
export function deviceMotionCtrl(
  deviceId: number,
  action: MotionAction,
  timeSeconds?: number,
): Promise<DeviceDto | null> {
  return invoke<DeviceDto | null>("device_motion_ctrl", {
    deviceId,
    action,
    timeSeconds: timeSeconds ?? null,
  });
}

/** `LoadFilesForDeviceAsync` — GET_FILES as the flat `parentIndex` listing. */
export function deviceGetFiles(deviceId: number): Promise<FileListingDto> {
  return invoke<FileListingDto>("device_get_files", { deviceId });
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
  return invoke<GetFileDto>("device_get_file", { deviceId, path, deviceFileSize });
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
  return invoke<SaveFileDto>("device_save_file", { deviceId, path, content, saveToken });
}

/** `VerifyFileAsync` — VERIFY_FILE against the editor's content; read-only, so no token. */
export function deviceVerifyFile(
  deviceId: number,
  path: string,
  content: string,
): Promise<VerifyFileDto> {
  return invoke<VerifyFileDto>("device_verify_file", { deviceId, path, content });
}
