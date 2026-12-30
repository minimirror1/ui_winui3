import type { BackendObjectCreateRequestDto } from "@/ipc/BackendObjectCreateRequestDto";
import type { BackendObjectSummaryDto } from "@/ipc/BackendObjectSummaryDto";
import type { BackendSettingsDto } from "@/ipc/BackendSettingsDto";
import type { BackendStoreCreateRequestDto } from "@/ipc/BackendStoreCreateRequestDto";
import type { ObjetNameEntry } from "@/lib/savedDeviceNames";
import { catalogTimeZoneId } from "@/lib/storeRegion";
import { DEFAULT_TIME_ZONE_ID } from "@/lib/time";
import { parseInvariantFloat } from "./invariantFloat";
import { isRegisterOnly, newObjectName, type NewStoreDraft, type WizardState } from "./machine";
import { uniqueObjects } from "./suggestMappings";

/**
 * Screen 6's "등록하기" (§B.8): the draft turned into an ordered list of server writes + the local
 * save + a final check (a new store's `registerOnly` finish stops after the store and PC). Items already done on an earlier attempt (`created`) are marked `done`, so
 * a retry or a resumed run continues instead of creating duplicates — resume instead of rollback.
 */
export type CommitAction = "createStore" | "createPc" | "updatePc" | "createObjects" | "save" | "verify";

export interface CommitItem {
  action: CommitAction;
  done: boolean;
  /** `createObjects` only. */
  total?: number;
  doneCount?: number;
}

export const DEFAULT_OPEN = "09:00";
export const DEFAULT_CLOSE = "18:00";
const WEEK = ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"];

/** Device ids (ascending) whose row asks for a new server object. */
export function devicesToCreate(state: WizardState): number[] {
  return Object.entries(state.devices.rows)
    .filter(([, row]) => row.target.kind === "create")
    .map(([id]) => Number(id))
    .sort((a, b) => a - b);
}

export function pcNeedsRename(state: WizardState): boolean {
  const choice = state.pc.choice;
  return choice?.kind === "existing" && choice.rename.trim() !== "" && choice.rename.trim() !== choice.pcName;
}

export function buildCommitPlan(state: WizardState): CommitItem[] {
  const items: CommitItem[] = [];
  if (state.store.choice?.kind === "new") {
    items.push({ action: "createStore", done: Boolean(state.created.storeId) });
  }
  if (state.pc.choice?.kind === "new") {
    items.push({ action: "createPc", done: Boolean(state.created.pcId) });
  } else if (pcNeedsRename(state)) {
    items.push({ action: "updatePc", done: false });
  }
  if (isRegisterOnly(state)) {
    // Server registration only: no objects (they are the device mapping), no local save, no check
    // (it would test the unchanged current assignment).
    return items;
  }
  const creates = devicesToCreate(state);
  if (creates.length > 0) {
    const doneCount = creates.filter((id) => state.created.objectIds[String(id)]).length;
    items.push({ action: "createObjects", done: doneCount === creates.length, total: creates.length, doneCount });
  }
  items.push({ action: "save", done: false }, { action: "verify", done: false });
  return items;
}

export function effectiveStoreId(state: WizardState): string | null {
  const choice = state.store.choice;
  if (choice?.kind === "existing") {
    return choice.storeId;
  }
  return state.created.storeId ?? null;
}

export function effectivePcId(state: WizardState): string | null {
  const choice = state.pc.choice;
  if (choice?.kind === "existing") {
    return choice.pcId;
  }
  return state.created.pcId ?? null;
}

/** A new store's name as it is sent: trimmed, inner whitespace runs collapsed to one space. */
export function normalizeStoreName(name: string): string {
  return name.trim().replace(/\s+/g, " ");
}

export function effectiveStoreName(state: WizardState): string {
  const choice = state.store.choice;
  if (!choice) {
    return "";
  }
  return choice.kind === "existing" ? choice.storeName : normalizeStoreName(choice.name);
}

export function effectivePcName(state: WizardState): string {
  const choice = state.pc.choice;
  if (!choice) {
    return "";
  }
  return choice.kind === "existing" ? choice.rename.trim() || choice.pcName : choice.name.trim();
}

/** The server objects of the chosen existing PC (none for a new PC). */
export function objectsOfChosenPc(state: WizardState): BackendObjectSummaryDto[] {
  const choice = state.pc.choice;
  if (choice?.kind !== "existing") {
    return [];
  }
  return uniqueObjects(state.store.detail?.pcs.find((pc) => pc.pcId === choice.pcId)?.objects ?? []);
}

/** This PC's zone as a catalog id, or null when the catalog has no such zone ("UTC", "Etc/GMT-8"). */
export function pcCatalogTimeZone(): string | null {
  try {
    return catalogTimeZoneId(Intl.DateTimeFormat().resolvedOptions().timeZone);
  } catch {
    return null;
  }
}

/**
 * The catalog id a new store is created with: `value` when it names a catalog zone, else this PC's
 * zone, else the app's PING zone, else Asia/Seoul.
 */
export function newStoreTimeZone(value?: string | null, pingTimeZoneId?: string): string {
  return catalogTimeZoneId(value) ?? pcCatalogTimeZone() ?? catalogTimeZoneId(pingTimeZoneId) ?? DEFAULT_TIME_ZONE_ID;
}

/** `POST /stores` for a new store. Blank coordinates go as `0` (§F Q2); 09:00–18:00 every day. */
export function buildStoreRequest(choice: NewStoreDraft, country: string): BackendStoreCreateRequestDto {
  return {
    storeName: normalizeStoreName(choice.name),
    countryCode: country,
    address: choice.address.trim(),
    latitude: parseInvariantFloat(choice.lat) ?? 0,
    longitude: parseInvariantFloat(choice.lng) ?? 0,
    timezone: newStoreTimeZone(choice.timezone),
    operateTimes: WEEK.map((dayOfWeek) => ({ dayOfWeek, openTime: DEFAULT_OPEN, closeTime: DEFAULT_CLOSE })),
  };
}

/** A new object for device `deviceId` — the fixed server fields of §B.7 / §F Q3; `name` is sent trimmed. */
export function buildObjectRequest(deviceId: number, name: string): BackendObjectCreateRequestDto {
  return {
    objectName: name.trim(),
    objectOperationTime: { startTime: DEFAULT_OPEN, endTime: DEFAULT_CLOSE },
    scheduleFlag: false,
    firmwareVersion: { boardId: String(deviceId), boardType: "ACC", version: "unknown" },
    operationStatus: "PLAY",
  };
}

/** What "이 PC에 저장" writes: the current settings with the wizard's choices folded in. */
export function buildSettingsDto(base: BackendSettingsDto, state: WizardState): BackendSettingsDto {
  const deviceObjectMappings: BackendSettingsDto["deviceObjectMappings"] = [];
  const createdObjects: BackendObjectSummaryDto[] = [];
  const ids = Object.keys(state.devices.rows)
    .map(Number)
    .sort((a, b) => a - b);
  for (const id of ids) {
    const row = state.devices.rows[String(id)];
    if (row.target.kind === "object") {
      deviceObjectMappings.push({ deviceId: id, objectId: row.target.objectId });
    } else if (row.target.kind === "create") {
      const objectId = state.created.objectIds[String(id)];
      if (objectId) {
        deviceObjectMappings.push({ deviceId: id, objectId });
        createdObjects.push({ objectId, objectName: newObjectName(row) });
      }
    }
  }

  return {
    ...base,
    isSyncEnabled: state.sync.enabled,
    baseUrl: state.server.baseUrl,
    storeId: effectiveStoreId(state) ?? "",
    storeName: effectiveStoreName(state),
    storeCountryCode: state.store.country,
    pcId: effectivePcId(state) ?? "",
    pcName: effectivePcName(state),
    deviceObjectMappings,
    serverObjects: uniqueObjects([...objectsOfChosenPc(state), ...createdObjects]),
  };
}

/**
 * Devices the wizard links to an *existing* server objet, with that objet's name (from `objects`,
 * the PC's objects as offered on the Devices step) — what gets written into the saved-devices list.
 */
export function linkedObjetNames(state: WizardState, objects: readonly BackendObjectSummaryDto[]): ObjetNameEntry[] {
  const entries: ObjetNameEntry[] = [];
  for (const [id, row] of Object.entries(state.devices.rows)) {
    const target = row.target;
    if (target.kind === "object") {
      const objetName = objects.find((object) => object.objectId === target.objectId)?.objectName;
      entries.push({ deviceId: Number(id), objetName });
    }
  }
  return entries;
}

/** Devices whose "새로 만들기" objet already exists on the server, with the name it was created with. */
export function createdObjetNames(state: WizardState): ObjetNameEntry[] {
  return devicesToCreate(state)
    .filter((id) => state.created.objectIds[String(id)])
    .map((id) => ({ deviceId: id, objetName: newObjectName(state.devices.rows[String(id)]) }));
}

/** Devices-only mode: just the mappings change; everything else stays as saved. */
export function buildMappingsOnlyDto(base: BackendSettingsDto, state: WizardState): BackendSettingsDto {
  const deviceObjectMappings = Object.entries(state.devices.rows)
    .map(([id, row]) => ({ deviceId: Number(id), target: row.target }))
    .filter((entry) => entry.target.kind === "object")
    .map((entry) => ({ deviceId: entry.deviceId, objectId: (entry.target as { objectId: string }).objectId }))
    .sort((a, b) => a.deviceId - b.deviceId);
  return { ...base, deviceObjectMappings };
}
