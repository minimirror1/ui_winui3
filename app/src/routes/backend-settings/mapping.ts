import type { BackendMappingEntryDto } from "@/ipc/BackendMappingEntryDto";
import type { BackendObjectSummaryDto } from "@/ipc/BackendObjectSummaryDto";

export interface MappingRow {
  objectId: string;
  objectName: string | null;
  /** The local device id mapped to this object, or `""` when nothing maps to it. */
  localObjectIdText: string;
}

/**
 * `BackendSettingsViewModel.RefreshMappedServerObjects` — one row per known server object (live
 * `ServerObjects` when the cascade fetched a PC, else the cached `server_objects` from the last
 * save), followed by a row for every mapping whose object id isn't in that list ("현재 서버
 * 목록에 없음").
 *
 * The WinUI source finds the mapped device id via `Dictionary.FirstOrDefault`, which returns
 * `default(KeyValuePair<int,string>)` — `(0, null)` — when nothing matches, so it has to special
 * -case device id `0` separately from "unmapped" (`localObjectId == 0 && !mappings.ContainsKey
 * (0)`). An `Array.find` returning `undefined` on no match doesn't share that ambiguity, so device
 * id `0` and "unmapped" fall out correctly without the extra check — same observable rows, no
 * workaround needed. Device ids are compared in ascending order (mirrors the WinUI `Dictionary`'s
 * de-facto insertion order via `acc-core`'s `BTreeMap`).
 */
export function buildMappingRows(
  serverObjects: BackendObjectSummaryDto[],
  deviceObjectMappings: BackendMappingEntryDto[],
  notInServerListLabel: string,
): MappingRow[] {
  const mappingsByDeviceIdAsc = [...deviceObjectMappings].sort((a, b) => a.deviceId - b.deviceId);
  const knownObjectIds = new Set(serverObjects.map((source) => source.objectId));

  const rows: MappingRow[] = serverObjects.map((source) => {
    const mapped = mappingsByDeviceIdAsc.find((entry) => entry.objectId === source.objectId);
    return {
      objectId: source.objectId,
      objectName: source.objectName,
      localObjectIdText: mapped ? String(mapped.deviceId) : "",
    };
  });

  for (const entry of mappingsByDeviceIdAsc) {
    if (!knownObjectIds.has(entry.objectId)) {
      rows.push({
        objectId: entry.objectId,
        objectName: notInServerListLabel,
        localObjectIdText: String(entry.deviceId),
      });
    }
  }

  return rows;
}
