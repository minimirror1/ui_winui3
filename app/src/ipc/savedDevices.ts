import { invoke } from "@tauri-apps/api/core";
import { invoke as invokeWithToast } from "./invoke";
import type { SavedDeviceDto } from "./SavedDeviceDto";
import type { SavedDeviceListDto } from "./SavedDeviceListDto";

/**
 * `saved_devices_load` — `null` means no file yet. Plain `invoke`, not the toast wrapper: a
 * missing or corrupt file is routine (first launch, hand-edited file) and the dashboard already
 * has its own `loadError` notice for it (`stores/savedDevicesStore.ts`).
 */
export function savedDevicesLoad(): Promise<SavedDeviceListDto | null> {
  return invoke<SavedDeviceListDto | null>("saved_devices_load");
}

/** `saved_devices_save` — validates, normalizes and atomically writes the list. */
export function savedDevicesSave(devices: SavedDeviceDto[]): Promise<SavedDeviceListDto> {
  return invokeWithToast<SavedDeviceListDto>("saved_devices_save", { devices });
}

/** `saved_devices_clear` — deletes the file. Idempotent. */
export function savedDevicesClear(): Promise<void> {
  return invokeWithToast<void>("saved_devices_clear");
}

/**
 * `saved_devices_open_file` — creates an empty v1 file first if absent, then opens it with the
 * OS default handler (`docs/scan-saved-devices-plan.md` §10 F4).
 */
export function savedDevicesOpenFile(): Promise<void> {
  return invokeWithToast<void>("saved_devices_open_file");
}
