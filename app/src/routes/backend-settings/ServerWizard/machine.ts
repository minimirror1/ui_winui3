import type { BackendStoreDetailDto } from "@/ipc/BackendStoreDetailDto";
import type { WizardError } from "./classifyWizardError";
import { normalizeName, uniqueObjects } from "./suggestMappings";

/**
 * The setup wizard's state machine (`docs/wizard-ux-redesign.md` §E.5) — a pure reducer, so step
 * order, guards and invalidation are tested without rendering. Secrets are not part of this state
 * at all: the API key lives only in the key screen's own `useState`.
 */

export type StepId = "intro" | "server" | "key" | "store" | "pc" | "devices" | "review" | "commit" | "done";

/** Which entry point opened the wizard (the status card's buttons, §D.2). */
export type Mode = "full" | "edit" | "keyOnly" | "devicesOnly";

export type Check =
  | { status: "idle" }
  | { status: "checking" }
  | { status: "ok"; ms: number | null }
  | { status: "warn"; ms: number | null; error: WizardError }
  | { status: "error"; error: WizardError };

export const IDLE: Check = { status: "idle" };

export interface NewStoreDraft {
  kind: "new";
  name: string;
  address: string;
  timezone: string;
  lat: string;
  lng: string;
}

export type StoreChoice = { kind: "existing"; storeId: string; storeName: string } | NewStoreDraft;

export type PcChoice =
  | { kind: "existing"; pcId: string; pcName: string; rename: string }
  | { kind: "new"; name: string };

export type DeviceTarget = { kind: "object"; objectId: string } | { kind: "create" } | { kind: "none" };

export interface DeviceRow {
  name: string;
  target: DeviceTarget;
  /**
   * The objet name typed for "새로 만들기" (untrimmed, as in the box). Absent until the default is
   * filled in (`DEVICE_NEW_NAME_DEFAULTS`) — also in progress saved before this field existed.
   */
  newName?: string;
  /** Set once the user picks a target by hand — auto-suggest never overwrites it. */
  touched: boolean;
}

/** The name a "새로 만들기" row's objet is created with: the typed name, trimmed ("" when unset). */
export function newObjectName(row: DeviceRow): string {
  return (row.newName ?? "").trim();
}

/**
 * Why a "새로 만들기" row's name cannot be sent: `pending` (default not filled in yet — no message),
 * `blank`, `duplicate` (an objet on the chosen PC already has it) or `duplicateRow` (an earlier row
 * creates the same name). Names compare by [`normalizeName`].
 */
export type NewNameIssue = "pending" | "blank" | "duplicate" | "duplicateRow";

export function newNameIssues(state: WizardState): Record<string, NewNameIssue> {
  const choice = state.pc.choice;
  const pcObjects =
    choice?.kind === "existing" ? (state.store.detail?.pcs.find((pc) => pc.pcId === choice.pcId)?.objects ?? []) : [];
  const existing = new Set(uniqueObjects(pcObjects).map((object) => normalizeName(object.objectName ?? "")));
  const taken = new Set<string>();
  const issues: Record<string, NewNameIssue> = {};
  const ids = Object.keys(state.devices.rows).sort((a, b) => Number(a) - Number(b));
  for (const id of ids) {
    const row = state.devices.rows[id];
    if (row.target.kind !== "create") {
      continue;
    }
    const name = normalizeName(newObjectName(row));
    if (row.newName === undefined) {
      issues[id] = "pending";
    } else if (name === "") {
      issues[id] = "blank";
    } else if (existing.has(name)) {
      issues[id] = "duplicate";
    } else if (taken.has(name)) {
      issues[id] = "duplicateRow";
    }
    taken.add(name);
  }
  return issues;
}

export interface Created {
  storeId?: string;
  pcId?: string;
  /** Device id (as a string key) → the object id created for it. */
  objectIds: Record<string, string>;
}

/**
 * What 등록하기 does after creating a NEW store (+ its PC): only register it on the server, or also
 * make it this program's assignment (save + objects + time-zone default + check). Existing-store
 * runs ignore it and always connect.
 */
export type Finish = "registerOnly" | "connectNow";

export interface WizardState {
  mode: Mode;
  step: StepId;
  server: { baseUrl: string; check: Check };
  key: { choice: "keep" | "replace"; check: Check };
  store: {
    country: string;
    choice: StoreChoice | null;
    detail: BackendStoreDetailDto | null;
    load: Check;
    /** A store change waiting for confirmation because `created.storeId` already exists. */
    pendingChange: StoreChoice | null;
  };
  pc: { choice: PcChoice | null };
  devices: {
    rows: Record<string, DeviceRow>;
    /** Auto-suggest ran for the current store/PC (re-runs after either changes). */
    suggested: boolean;
    /** Device id whose link was just released by picking its object for another device. */
    released: number | null;
  };
  sync: { enabled: boolean };
  /** Asked on review for a new store only; defaults to `registerOnly` (nothing local changes). */
  finish: Finish;
  created: Created;
  /** Set by a review "바꾸기" link: NEXT skips ahead to review once everything is complete again. */
  returnToReview: boolean;
}

export interface WizardSeed {
  mode: Mode;
  baseUrl: string;
  country: string;
  syncEnabled: boolean;
  apiKeyPresent: boolean;
}

export function initialState(seed: WizardSeed): WizardState {
  const order = stepOrder(seed.mode);
  return {
    mode: seed.mode,
    step: order[0],
    server: { baseUrl: seed.baseUrl, check: IDLE },
    key: { choice: seed.apiKeyPresent ? "keep" : "replace", check: IDLE },
    store: { country: seed.country, choice: null, detail: null, load: IDLE, pendingChange: null },
    pc: { choice: null },
    devices: { rows: {}, suggested: false, released: null },
    sync: { enabled: seed.syncEnabled },
    finish: "registerOnly",
    created: { objectIds: {} },
    returnToReview: false,
  };
}

/** The screens a mode walks through, in order. `commit`/`done` follow `review` in full/edit. */
export function stepOrder(mode: Mode): StepId[] {
  switch (mode) {
    case "full":
      return ["intro", "server", "key", "store", "pc", "devices", "review"];
    case "edit":
      return ["server", "key", "store", "pc", "devices", "review"];
    case "keyOnly":
      return ["key"];
    case "devicesOnly":
      return ["devices"];
  }
}

/** The six numbered steps of the progress indicator (§B.0). */
export const NUMBERED_STEPS = ["server", "key", "store", "pc", "devices", "review"] as const;

export function stepNumber(step: StepId): number | null {
  if (step === "commit") {
    return NUMBERED_STEPS.length;
  }
  const index = (NUMBERED_STEPS as readonly StepId[]).indexOf(step);
  return index === -1 ? null : index + 1;
}

const passed = (check: Check) => check.status === "ok" || check.status === "warn";

/** Whether `step` holds everything NEXT needs (§E.5 transition rules). */
export function canAdvance(state: WizardState, step: StepId = state.step): boolean {
  switch (step) {
    case "intro":
      return true;
    case "server":
      return passed(state.server.check);
    case "key":
      return state.key.check.status === "ok";
    case "store": {
      const choice = state.store.choice;
      if (!choice) {
        return false;
      }
      return choice.kind === "new" || state.store.detail?.storeId === choice.storeId;
    }
    case "pc":
      return state.pc.choice !== null;
    case "devices":
      return state.devices.suggested && Object.keys(newNameIssues(state)).length === 0;
    default:
      return false;
  }
}

function storeIdentity(choice: StoreChoice | null): string | null {
  if (!choice) {
    return null;
  }
  return choice.kind === "existing" ? `existing:${choice.storeId}` : `new:${choice.name.trim()}`;
}

function pcIdentity(choice: PcChoice | null): string | null {
  if (!choice) {
    return null;
  }
  return choice.kind === "existing" ? `existing:${choice.pcId}` : "new";
}

export type WizardEvent =
  | { type: "NEXT" }
  | { type: "BACK" }
  | { type: "GOTO"; step: StepId; returnToReview?: boolean }
  | { type: "SERVER_URL"; baseUrl: string }
  | { type: "SERVER_CHECK"; check: Check }
  | { type: "KEY_CHOICE"; choice: "keep" | "replace" }
  | { type: "KEY_CHECK"; check: Check }
  | { type: "STORE_COUNTRY"; country: string }
  | { type: "STORE_CHOICE"; choice: StoreChoice }
  | { type: "STORE_CHANGE_CONFIRM" }
  | { type: "STORE_CHANGE_CANCEL" }
  | { type: "STORE_LOAD"; check: Check }
  | { type: "STORE_DETAIL"; detail: BackendStoreDetailDto }
  | { type: "PC_CHOICE"; choice: PcChoice }
  | { type: "DEVICES_SUGGESTED"; rows: Record<string, DeviceRow> }
  | { type: "DEVICE_TARGET"; deviceId: number; target: DeviceTarget }
  | { type: "DEVICE_NEW_NAME"; deviceId: number; name: string }
  /** Fills `newName` for rows that have none yet; a row that has one keeps it. */
  | { type: "DEVICE_NEW_NAME_DEFAULTS"; names: Record<string, string> }
  | { type: "SYNC"; enabled: boolean }
  | { type: "FINISH"; finish: Finish }
  | { type: "CREATED"; patch: Partial<Created> }
  | { type: "COMMIT_START" }
  | { type: "COMMIT_ABORT" }
  | { type: "COMMIT_DONE" }
  | { type: "RESTORE"; state: WizardState };

function applyStoreChoice(state: WizardState, choice: StoreChoice): WizardState {
  const changed = storeIdentity(choice) !== storeIdentity(state.store.choice);
  if (!changed) {
    // Same store, e.g. the new-store form re-submitted with an edited address.
    return { ...state, store: { ...state.store, choice, pendingChange: null } };
  }
  return {
    ...state,
    store: {
      ...state.store,
      choice,
      pendingChange: null,
      detail: choice.kind === "existing" && state.store.detail?.storeId === choice.storeId ? state.store.detail : null,
      load: IDLE,
    },
    pc: { choice: null },
    devices: { rows: {}, suggested: false, released: null },
    created: { objectIds: {} },
  };
}

export function reducer(state: WizardState, event: WizardEvent): WizardState {
  switch (event.type) {
    case "NEXT": {
      if (!canAdvance(state)) {
        return state;
      }
      const order = stepOrder(state.mode);
      let index = order.indexOf(state.step) + 1;
      if (state.returnToReview) {
        while (index < order.length - 1 && canAdvance(state, order[index])) {
          index += 1;
        }
      }
      if (index >= order.length) {
        return state; // The last screen's own primary action (등록하기 / 저장) takes over.
      }
      const step = order[index];
      return { ...state, step, returnToReview: step === "review" ? false : state.returnToReview };
    }
    case "BACK": {
      const order = stepOrder(state.mode);
      const index = order.indexOf(state.step);
      if (index <= 0) {
        return state;
      }
      return { ...state, step: order[index - 1] };
    }
    case "GOTO":
      return { ...state, step: event.step, returnToReview: event.returnToReview ?? false };
    case "SERVER_URL":
      return { ...state, server: { baseUrl: event.baseUrl, check: IDLE } };
    case "SERVER_CHECK":
      return { ...state, server: { ...state.server, check: event.check } };
    case "KEY_CHOICE":
      return { ...state, key: { choice: event.choice, check: IDLE } };
    case "KEY_CHECK":
      return { ...state, key: { ...state.key, check: event.check } };
    case "STORE_COUNTRY":
      return { ...state, store: { ...state.store, country: event.country } };
    case "STORE_CHOICE": {
      const changed = storeIdentity(event.choice) !== storeIdentity(state.store.choice);
      if (changed && state.created.storeId) {
        // The store already made on the server stays there — ask before leaving it behind.
        return { ...state, store: { ...state.store, pendingChange: event.choice } };
      }
      return applyStoreChoice(state, event.choice);
    }
    case "STORE_CHANGE_CONFIRM":
      return state.store.pendingChange ? applyStoreChoice(state, state.store.pendingChange) : state;
    case "STORE_CHANGE_CANCEL":
      return { ...state, store: { ...state.store, pendingChange: null } };
    case "STORE_LOAD":
      return { ...state, store: { ...state.store, load: event.check } };
    case "STORE_DETAIL": {
      const choice = state.store.choice;
      if (choice?.kind !== "existing" || choice.storeId !== event.detail.storeId) {
        return state; // A stale response for a store no longer chosen.
      }
      return { ...state, store: { ...state.store, detail: event.detail, load: { status: "ok", ms: null } } };
    }
    case "PC_CHOICE": {
      if (pcIdentity(event.choice) === pcIdentity(state.pc.choice)) {
        return { ...state, pc: { choice: event.choice } };
      }
      // A PC made on the server for the previous choice stays there; its objects are not reused.
      return {
        ...state,
        pc: { choice: event.choice },
        devices: { rows: {}, suggested: false, released: null },
        created: state.created.storeId ? { storeId: state.created.storeId, objectIds: {} } : { objectIds: {} },
      };
    }
    case "DEVICES_SUGGESTED":
      return { ...state, devices: { rows: event.rows, suggested: true, released: null } };
    case "DEVICE_TARGET": {
      const { rows, released } = assignTarget(state.devices.rows, event.deviceId, event.target);
      return { ...state, devices: { ...state.devices, rows, released } };
    }
    case "DEVICE_NEW_NAME": {
      const key = String(event.deviceId);
      const row = state.devices.rows[key];
      if (!row) {
        return state;
      }
      // Touched, so a re-suggest keeps the row (and its typed name) as it is.
      const rows = { ...state.devices.rows, [key]: { ...row, newName: event.name, touched: true } };
      return { ...state, devices: { ...state.devices, rows } };
    }
    case "DEVICE_NEW_NAME_DEFAULTS": {
      let rows = state.devices.rows;
      for (const [key, name] of Object.entries(event.names)) {
        const row = rows[key];
        if (row && row.newName === undefined) {
          rows = { ...rows, [key]: { ...row, newName: name } };
        }
      }
      return rows === state.devices.rows ? state : { ...state, devices: { ...state.devices, rows } };
    }
    case "SYNC":
      return { ...state, sync: { enabled: event.enabled } };
    case "FINISH":
      return { ...state, finish: event.finish };
    case "CREATED":
      return {
        ...state,
        created: {
          ...state.created,
          ...event.patch,
          objectIds: { ...state.created.objectIds, ...(event.patch.objectIds ?? {}) },
        },
      };
    case "COMMIT_START":
      return { ...state, step: "commit" };
    case "COMMIT_ABORT":
      return { ...state, step: "review" };
    case "COMMIT_DONE":
      return { ...state, step: "done" };
    case "RESTORE":
      return event.state;
  }
}

/** A new-store run whose 등록하기 only registers on the server (the default for a new store). */
export function isRegisterOnly(state: WizardState): boolean {
  return state.store.choice?.kind === "new" && state.finish === "registerOnly";
}

/**
 * Points `deviceId` at `target`, marking the row touched. An object can back only one device:
 * picking one another row already uses sets that row to "연결 안 함" and reports it as `released`.
 */
export function assignTarget(
  rows: Record<string, DeviceRow>,
  deviceId: number,
  target: DeviceTarget,
): { rows: Record<string, DeviceRow>; released: number | null } {
  const key = String(deviceId);
  const current = rows[key];
  if (!current) {
    return { rows, released: null };
  }
  const next: Record<string, DeviceRow> = { ...rows, [key]: { ...current, target, touched: true } };
  let released: number | null = null;
  if (target.kind === "object") {
    for (const [otherKey, row] of Object.entries(rows)) {
      if (otherKey !== key && row.target.kind === "object" && row.target.objectId === target.objectId) {
        next[otherKey] = { ...row, target: { kind: "none" }, touched: true };
        released = Number(otherKey);
      }
    }
  }
  return { rows: next, released };
}
