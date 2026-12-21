import type { SavedDeviceDto } from "@/ipc/SavedDeviceDto";
import { isStructuredName } from "@/lib/savedDeviceNameFormat";

/** A device id and the name of the server objet it was linked to (or created for). */
export interface ObjetNameEntry {
  deviceId: number;
  objetName: string | null | undefined;
}

/**
 * Writes each non-empty objet name into the saved-devices list as that device's name: missing ids
 * are appended (no note), existing entries keep their note — and their name too when it already
 * follows the three-part rule (`isStructuredName`) — every other device stays as it was.
 * Returns `null` when nothing would change, so callers can skip the write.
 */
export function applyObjetNamesToSavedDevices(
  devices: readonly SavedDeviceDto[],
  entries: readonly ObjetNameEntry[],
): SavedDeviceDto[] | null {
  const next = devices.map((device) => ({ ...device }));
  let changed = false;
  for (const entry of entries) {
    const name = entry.objetName?.trim() ?? "";
    if (name === "") {
      continue;
    }
    const existing = next.find((device) => device.id === entry.deviceId);
    if (!existing) {
      next.push({ id: entry.deviceId, name, note: null });
      changed = true;
    } else if (existing.name !== name && !isStructuredName(existing.name)) {
      existing.name = name;
      changed = true;
    }
  }
  return changed ? next : null;
}
