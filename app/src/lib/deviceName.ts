import type { BackendMappingEntryDto } from "@/ipc/BackendMappingEntryDto";
import type { BackendObjectSummaryDto } from "@/ipc/BackendObjectSummaryDto";

type Translate = (key: string, options?: Record<string, unknown>) => string;

/**
 * `name` is a placeholder — empty, the literal English auto-generated default for `id` (e.g.
 * "Device 3", any case/whitespace/leading zeros) that Rust `saved_devices::validate` and
 * `SavedDevicesEditor`'s "검색 결과로 채우기" can persist into saved-devices.json regardless of the
 * UI's current language, or the current language's `Device_DefaultName` text for `id`.
 */
export function isPlaceholderName(name: string, id: number, t: Translate): boolean {
  const trimmed = name.trim();
  return (
    trimmed === "" ||
    new RegExp(`^Device\\s+0*${id}$`, "i").test(trimmed) ||
    trimmed === t("Device_DefaultName", { id }).trim()
  );
}

/** The `objectName` of the server objet device `id` is linked to, or `null` when unlinked/unnamed. */
export function linkedObjetName(
  id: number,
  mappings: readonly BackendMappingEntryDto[],
  objects: readonly BackendObjectSummaryDto[],
): string | null {
  const objectId = mappings.find((mapping) => mapping.deviceId === id)?.objectId;
  if (objectId === undefined) {
    return null;
  }
  return objects.find((object) => object.objectId === objectId)?.objectName ?? null;
}

export interface DeviceNameSources {
  id: number;
  /** The saved-devices list name for `id`. */
  savedName?: string | null;
  /** The linked server objet name (`deviceObjectMappings` → `serverObjects`). */
  objetName?: string | null;
  /** The live device's name — Rust `apply_backend_names` stamps the linked objet name into it. */
  liveName?: string | null;
}

/**
 * The one device display rule: a real saved-list name, else the linked server objet name (from the
 * mappings, else the live device name Rust filled from them), else `Device_DefaultName` ("장치 {id}").
 * Empty and "Device N" placeholder values never win. Display-only — never mutates stored names.
 */
export function resolveDeviceDisplayName(sources: DeviceNameSources, t: Translate): string {
  const { id } = sources;
  for (const candidate of [sources.savedName, sources.objetName, sources.liveName]) {
    if (candidate && !isPlaceholderName(candidate, id, t)) {
      return candidate.trim();
    }
  }
  return t("Device_DefaultName", { id });
}
