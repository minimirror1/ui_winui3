import { invoke } from "@tauri-apps/api/core";
import type { DeviceDto } from "./DeviceDto";
import type { MotorDto } from "./MotorDto";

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
