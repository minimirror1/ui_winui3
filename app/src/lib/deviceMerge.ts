import type { DeviceDto } from "@/ipc/DeviceDto";
import type { SavedDeviceDto } from "@/ipc/SavedDeviceDto";

/**
 * Where a dashboard row comes from — the saved list, the last scan, or both. Pure view-model
 * concept: `stores/deviceStore.ts`'s `devices`/`order` stay scan-only (`docs/scan-saved-devices-plan.md`
 * §1), so `mergeDashboardDevices` is what the dashboard actually renders from.
 */
export type DeviceSource = "saved" | "scan" | "both";

/** One dashboard row. `device === null` ⇔ `source === "saved"` (missing); `saved === null` ⇔ `source === "scan"` (extra). */
export interface MergedDevice {
  id: number;
  source: DeviceSource;
  device: DeviceDto | null;
  saved: SavedDeviceDto | null;
}

export interface MergeSummary {
  savedCount: number;
  scannedCount: number;
  bothCount: number;
  /** Saved, not found by the scan. */
  missingIds: number[];
  /** Found by the scan, not in the saved list. */
  extraIds: number[];
  /** Subset of `missingIds` outside the scan range that produced the current grid (§7). */
  outOfRangeIds: number[];
}

/** Sorted by id ascending. `saved === null` (no saved list loaded) ⇒ every row is `"scan"`. */
export function mergeDashboardDevices(
  saved: SavedDeviceDto[] | null,
  devices: Record<number, DeviceDto>,
  order: number[],
): MergedDevice[] {
  const savedById = new Map((saved ?? []).map((device) => [device.id, device]));
  const ids = new Set<number>([...savedById.keys(), ...order]);

  return Array.from(ids)
    .sort((a, b) => a - b)
    .map((id) => {
      const device = devices[id] ?? null;
      const savedDevice = savedById.get(id) ?? null;
      const source: DeviceSource = savedDevice
        ? device
          ? "both"
          : "saved"
        : "scan";
      return { id, source, device, saved: savedDevice };
    });
}

export function summarizeMerge(
  rows: MergedDevice[],
  range: { startId: number; endId: number } | null,
): MergeSummary {
  const missingIds = rows.filter((row) => row.source === "saved").map((row) => row.id);
  const extraIds = rows.filter((row) => row.source === "scan").map((row) => row.id);
  const bothCount = rows.filter((row) => row.source === "both").length;

  return {
    savedCount: rows.filter((row) => row.source !== "scan").length,
    scannedCount: rows.filter((row) => row.source !== "saved").length,
    bothCount,
    missingIds,
    extraIds,
    outOfRangeIds: range
      ? missingIds.filter((id) => id < range.startId || id > range.endId)
      : [],
  };
}
