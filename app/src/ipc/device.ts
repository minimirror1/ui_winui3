import { invoke } from "@tauri-apps/api/core";
import type { DeviceDto } from "./DeviceDto";

/** All `invoke()` calls live under `src/ipc/*` — never call `invoke` directly from UI code. */
export function devicePing(deviceId: number): Promise<DeviceDto | null> {
  return invoke<DeviceDto | null>("device_ping", { deviceId });
}

export function deviceScan(startId: number, endId: number): Promise<DeviceDto[]> {
  return invoke<DeviceDto[]>("device_scan", { startId, endId });
}
