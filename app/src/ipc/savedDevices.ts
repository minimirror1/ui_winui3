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

/**
 * `saved_devices_save` — validates, normalizes and atomically writes the list. `origin: "undo"`
 * records the write as 되돌리기 in the operation history.
 */
export function savedDevicesSave(devices: SavedDeviceDto[], origin?: "undo"): Promise<SavedDeviceListDto> {
  return invokeWithToast<SavedDeviceListDto>("saved_devices_save", { devices, origin });
}

/** `saved_devices_clear` — deletes the file. Idempotent. `origin` as in `savedDevicesSave`. */
export function savedDevicesClear(origin?: "undo"): Promise<void> {
  return invokeWithToast<void>("saved_devices_clear", origin ? { origin } : undefined);
}

/**
 * `saved_devices_open_file` — creates an empty v1 file first if absent, then opens it with the
 * OS default handler (`docs/scan-saved-devices-plan.md` §10 F4).
 */
export function savedDevicesOpenFile(): Promise<void> {
  return invokeWithToast<void>("saved_devices_open_file");
}
