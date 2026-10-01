import type { BackendMappingEntryDto } from "@/ipc/BackendMappingEntryDto";
import type { BackendObjectSummaryDto } from "@/ipc/BackendObjectSummaryDto";

/** `BackendObjectMappingEditorRow`. */
export interface MappingEditorRow {
  objectId: string;
  objectName: string | null;
  /** Editable text; parsed/validated only on save, same as the WinUI text box. */
  localObjectIdText: string;
}

/**
 * `BackendObjectMappingEditorViewModel`'s constructor — dedupes `serverObjects` by object id
 * (first occurrence wins, blank ids dropped) into the editable rows, then splits the current
 * mappings into those rows (`serverRows`) and whatever maps to an object id no longer in the
 * server list (`missingRows`, ordered by device id ascending — `MissingServerObjectMappings`).
 */
export function buildMappingEditorRows(
  serverObjects: BackendObjectSummaryDto[],
  currentMappings: BackendMappingEntryDto[],
): { serverRows: MappingEditorRow[]; missingRows: MappingEditorRow[] } {
  const seen = new Set<string>();
  const sources: BackendObjectSummaryDto[] = [];
  for (const source of serverObjects) {
    if (!source.objectId.trim() || seen.has(source.objectId)) {
      continue;
    }
    seen.add(source.objectId);
    sources.push(source);
  }

  const serverRows = sources.map((source) => ({
    objectId: source.objectId,
    objectName: source.objectName,
    localObjectIdText: findLocalObjectIdText(currentMappings, source.objectId),
  }));

  const sourceIds = new Set(sources.map((source) => source.objectId));
  const missingRows = [...currentMappings]
    .sort((a, b) => a.deviceId - b.deviceId)
    .filter((mapping) => !sourceIds.has(mapping.objectId))
    .map((mapping) => ({
      objectId: mapping.objectId,
      objectName: null as string | null,
      localObjectIdText: String(mapping.deviceId),
    }));

  return { serverRows, missingRows };
}

function findLocalObjectIdText(mappings: BackendMappingEntryDto[], objectId: string): string {
  const found = mappings.find((mapping) => mapping.objectId === objectId);
  return found ? String(found.deviceId) : "";
}

export type MappingBuildResult =
  | { ok: true; mappings: BackendMappingEntryDto[] }
  | { ok: false; error: "non-numeric" | "duplicate" };

const SIGNED_INTEGER = /^[+-]?\d+$/;

/**
 * `BackendObjectMappingEditorViewModel.TryBuildMappings` — an empty local id deletes that row's
 * mapping (just skipped); a non-integer value or a value that repeats an earlier row's id fails
 * the whole save (`args.Cancel = true` in WinUI), same as here: the caller gets `ok: false`
 * instead of a partial result.
 */
export function tryBuildMappings(rows: MappingEditorRow[]): MappingBuildResult {
  const mappings: BackendMappingEntryDto[] = [];
  const seenDeviceIds = new Set<number>();

  for (const row of rows) {
    const value = row.localObjectIdText.trim();
    if (value === "") {
      continue;
    }

    if (!SIGNED_INTEGER.test(value)) {
      return { ok: false, error: "non-numeric" };
    }

    const deviceId = Number(value);
    if (seenDeviceIds.has(deviceId)) {
      return { ok: false, error: "duplicate" };
    }

    seenDeviceIds.add(deviceId);
    mappings.push({ deviceId, objectId: row.objectId });
  }

  return { ok: true, mappings };
}
