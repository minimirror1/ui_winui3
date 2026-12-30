import { newStoreTimeZone } from "./commitPlan";
import {
  IDLE,
  type Created,
  type DeviceRow,
  type Finish,
  type Mode,
  type PcChoice,
  type StepId,
  type StoreChoice,
  type WizardState,
} from "./machine";

/**
 * "이어서 하기" (§B.0, §E.5): the wizard's progress in `localStorage`. Serialization is an explicit
 * whitelist — check results, the fetched store detail, and above all the API key / Bearer token
 * are never written (the key is not even in `WizardState`).
 */
export const STORAGE_KEY = "acc:serverWizard:v1";
const SCHEMA_VERSION = 1;
export const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export interface SavedProgress {
  v: number;
  savedAt: number;
  mode: Mode;
  step: StepId;
  baseUrl: string;
  keyChoice: "keep" | "replace";
  country: string;
  storeChoice: StoreChoice | null;
  pcChoice: PcChoice | null;
  rows: Record<string, DeviceRow>;
  devicesSuggested: boolean;
  syncEnabled: boolean;
  /** Absent in progress saved before the finish choice existed → the default. */
  finish?: Finish;
  created: Created;
}

/** Only full/edit runs are resumable; single-screen modes just close. */
export function isResumableMode(mode: Mode): boolean {
  return mode === "full" || mode === "edit";
}

function storeChoiceOut(choice: StoreChoice | null): StoreChoice | null {
  if (!choice) {
    return null;
  }
  return choice.kind === "existing"
    ? { kind: "existing", storeId: choice.storeId, storeName: choice.storeName }
    : {
        kind: "new",
        name: choice.name,
        address: choice.address,
        timezone: choice.timezone,
        lat: choice.lat,
        lng: choice.lng,
      };
}

function pcChoiceOut(choice: PcChoice | null): PcChoice | null {
  if (!choice) {
    return null;
  }
  return choice.kind === "existing"
    ? { kind: "existing", pcId: choice.pcId, pcName: choice.pcName, rename: choice.rename }
    : { kind: "new", name: choice.name };
}

export function serialize(state: WizardState, now: number = Date.now()): SavedProgress {
  const rows: Record<string, DeviceRow> = {};
  for (const [id, row] of Object.entries(state.devices.rows)) {
    const target =
      row.target.kind === "object" ? { kind: "object" as const, objectId: row.target.objectId } : { kind: row.target.kind };
    rows[id] = { name: row.name, target, touched: row.touched, ...(row.newName !== undefined ? { newName: row.newName } : {}) };
  }
  return {
    v: SCHEMA_VERSION,
    savedAt: now,
    mode: state.mode,
    // A run interrupted mid-commit resumes at the review screen; `created` skips what exists.
    step: state.step === "commit" ? "review" : state.step,
    baseUrl: state.server.baseUrl,
    keyChoice: state.key.choice,
    country: state.store.country,
    storeChoice: storeChoiceOut(state.store.choice),
    pcChoice: pcChoiceOut(state.pc.choice),
    rows,
    devicesSuggested: state.devices.suggested,
    syncEnabled: state.sync.enabled,
    finish: state.finish,
    created: {
      ...(state.created.storeId ? { storeId: state.created.storeId } : {}),
      ...(state.created.pcId ? { pcId: state.created.pcId } : {}),
      objectIds: { ...state.created.objectIds },
    },
  };
}

export function saveProgress(state: WizardState, now: number = Date.now()): void {
  if (!isResumableMode(state.mode) || state.step === "intro" || state.step === "done") {
    return;
  }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(serialize(state, now)));
  } catch {
    // Storage full / unavailable — resuming is a convenience, never a reason to fail.
  }
}

export function clearProgress(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Same as above.
  }
}

/** The saved progress, or `null` (and the entry dropped) when absent, corrupt, stale or another schema. */
export function loadProgress(now: number = Date.now()): SavedProgress | null {
  let text: string | null;
  try {
    text = localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
  if (!text) {
    return null;
  }
  try {
    const parsed = JSON.parse(text) as Partial<SavedProgress> | null;
    if (
      !parsed ||
      typeof parsed !== "object" ||
      parsed.v !== SCHEMA_VERSION ||
      typeof parsed.savedAt !== "number" ||
      now - parsed.savedAt > MAX_AGE_MS ||
      !isResumableMode(parsed.mode as Mode) ||
      typeof parsed.step !== "string" ||
      typeof parsed.baseUrl !== "string" ||
      typeof parsed.country !== "string" ||
      !parsed.created ||
      typeof parsed.created.objectIds !== "object"
    ) {
      clearProgress();
      return null;
    }
    return parsed as SavedProgress;
  } catch {
    clearProgress();
    return null;
  }
}

/** Rebuilds a wizard state from saved progress. Checks start idle and re-run on their screen. */
export function restoreState(saved: SavedProgress, pingTimeZoneId?: string): WizardState {
  // Progress saved while the time zone was free text can hold "-7" or "".
  const choice =
    saved.storeChoice?.kind === "new"
      ? { ...saved.storeChoice, timezone: newStoreTimeZone(saved.storeChoice.timezone, pingTimeZoneId) }
      : (saved.storeChoice ?? null);
  return {
    mode: saved.mode,
    step: saved.step,
    server: { baseUrl: saved.baseUrl, check: IDLE },
    key: { choice: saved.keyChoice === "replace" ? "replace" : "keep", check: IDLE },
    store: { country: saved.country, choice, detail: null, load: IDLE, pendingChange: null },
    pc: { choice: saved.pcChoice ?? null },
    devices: { rows: saved.rows ?? {}, suggested: Boolean(saved.devicesSuggested), released: null },
    sync: { enabled: saved.syncEnabled !== false },
    finish: saved.finish === "connectNow" ? "connectNow" : "registerOnly",
    created: { ...saved.created, objectIds: { ...saved.created.objectIds } },
    returnToReview: false,
  };
}
