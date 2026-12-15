import type { BackendMappingEntryDto } from "@/ipc/BackendMappingEntryDto";
import type { BackendObjectSummaryDto } from "@/ipc/BackendObjectSummaryDto";
import type { DeviceRow } from "./machine";

export interface WizardDevice {
  id: number;
  name: string;
}

/** Spaces, case and `-`/`_` ignored — "Arm-01" matches "arm 01". */
export function normalizeName(name: string): string {
  return name.toLowerCase().replace(/[\s_-]+/g, "");
}

/**
 * The server objects of one PC, deduped by id (first wins, blank ids dropped) — the same cleanup
 * the old mapping editor did before offering objects as choices.
 */
export function uniqueObjects(objects: readonly BackendObjectSummaryDto[]): BackendObjectSummaryDto[] {
  const seen = new Set<string>();
  const result: BackendObjectSummaryDto[] = [];
  for (const object of objects) {
    if (!object.objectId.trim() || seen.has(object.objectId)) {
      continue;
    }
    seen.add(object.objectId);
    result.push(object);
  }
  return result;
}

/**
 * Saved devices ∪ devices found now ∪ devices that only appear in a saved mapping (so saving the
 * wizard never silently drops a mapping), by id ascending. A found device's name wins unless it is
 * blank — an unnamed scan result never overwrites a saved name.
 */
export function mergeDevices(
  saved: readonly WizardDevice[],
  found: readonly WizardDevice[],
  mappings: readonly BackendMappingEntryDto[],
  fallbackName: (id: number) => string,
): WizardDevice[] {
  const byId = new Map<number, WizardDevice>();
  for (const device of saved) {
    byId.set(device.id, device);
  }
  for (const device of found) {
    if (device.name.trim() !== "" || !byId.has(device.id)) {
      byId.set(device.id, device);
    }
  }
  for (const mapping of mappings) {
    if (!byId.has(mapping.deviceId)) {
      byId.set(mapping.deviceId, { id: mapping.deviceId, name: fallbackName(mapping.deviceId) });
    }
  }
  return [...byId.values()].sort((a, b) => a.id - b.id);
}

export interface SuggestInput {
  devices: readonly WizardDevice[];
  objects: readonly BackendObjectSummaryDto[];
  savedMappings: readonly BackendMappingEntryDto[];
  /** Rows already in the wizard; `touched` ones are kept as they are. */
  existing: Record<string, DeviceRow>;
  /** "새로 만들기" allowed (false in the devices-only fix-up mode, which never writes to the server). */
  allowCreate: boolean;
}

/** A re-suggested row keeps the "새로 만들기" name it already had. */
function keptNewName(row: DeviceRow | undefined): Pick<DeviceRow, "newName"> {
  return row?.newName !== undefined ? { newName: row.newName } : {};
}

/**
 * §B.7 auto-suggest: (1) a saved mapping whose object is on this PC, (2) an exact normalized name
 * match, (3) otherwise "새로 만들기" when the PC has no objects at all (a new PC/store), else
 * "연결 안 함". Each object is suggested for at most one device.
 */
export function suggestMappings(input: SuggestInput): Record<string, DeviceRow> {
  const objects = uniqueObjects(input.objects);
  const objectIds = new Set(objects.map((object) => object.objectId));
  const used = new Set<string>();
  const rows: Record<string, DeviceRow> = {};

  // Hand-picked rows first, so their objects are not suggested for anyone else.
  for (const device of input.devices) {
    const row = input.existing[String(device.id)];
    if (row?.touched) {
      const target = row.target.kind === "object" && !objectIds.has(row.target.objectId) ? { kind: "none" as const } : row.target;
      rows[String(device.id)] = { name: device.name, target, touched: true, ...keptNewName(row) };
      if (target.kind === "object") {
        used.add(target.objectId);
      }
    }
  }

  for (const device of input.devices) {
    const key = String(device.id);
    if (rows[key]) {
      continue;
    }
    const saved = input.savedMappings.find((mapping) => mapping.deviceId === device.id);
    if (saved && objectIds.has(saved.objectId) && !used.has(saved.objectId)) {
      used.add(saved.objectId);
      rows[key] = { name: device.name, target: { kind: "object", objectId: saved.objectId }, touched: false, ...keptNewName(input.existing[key]) };
    }
  }

  for (const device of input.devices) {
    const key = String(device.id);
    if (rows[key]) {
      continue;
    }
    const wanted = normalizeName(device.name);
    const match = objects.find(
      (object) => !used.has(object.objectId) && wanted !== "" && normalizeName(object.objectName ?? "") === wanted,
    );
    if (match) {
      used.add(match.objectId);
      rows[key] = { name: device.name, target: { kind: "object", objectId: match.objectId }, touched: false, ...keptNewName(input.existing[key]) };
      continue;
    }
    rows[key] = {
      name: device.name,
      target: input.allowCreate && objects.length === 0 ? { kind: "create" } : { kind: "none" },
      touched: false,
      ...keptNewName(input.existing[key]),
    };
  }

  return rows;
}

export interface MappingSummary {
  matched: number;
  create: number;
  none: number;
}

export function summarizeRows(rows: Record<string, DeviceRow>): MappingSummary {
  const summary: MappingSummary = { matched: 0, create: 0, none: 0 };
  for (const row of Object.values(rows)) {
    if (row.target.kind === "object") {
      summary.matched += 1;
    } else if (row.target.kind === "create") {
      summary.create += 1;
    } else {
      summary.none += 1;
    }
  }
  return summary;
}

/** i18n key for the Devices-step summary line; null when nothing is paired or created. */
export function summaryKey(summary: MappingSummary): string | null {
  if (summary.matched > 0 && summary.create > 0) return "RegWizard_Devices_Summary_Both";
  // "모두" (all) only holds when no device is left unlinked.
  if (summary.matched > 0) return summary.none === 0 ? "RegWizard_Devices_Summary_AllMatched" : "RegWizard_Devices_Summary_SomeMatched";
  if (summary.create > 0) return summary.none === 0 ? "RegWizard_Devices_Summary_AllCreate" : "RegWizard_Devices_Summary_SomeCreate";
  return null;
}
