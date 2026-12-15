import { describe, expect, it } from "vitest";
import type { BackendStoreDetailDto } from "@/ipc/BackendStoreDetailDto";
import {
  assignTarget,
  canAdvance,
  initialState,
  isRegisterOnly,
  newNameIssues,
  newObjectName,
  reducer,
  stepOrder,
  type DeviceRow,
  type WizardEvent,
  type WizardState,
} from "./machine";

const seed = { mode: "full" as const, baseUrl: "https://a.example", country: "KR", syncEnabled: true, apiKeyPresent: false };

function run(state: WizardState, ...events: WizardEvent[]): WizardState {
  return events.reduce(reducer, state);
}

const detail = (storeId: string): BackendStoreDetailDto => ({
  storeId,
  storeName: storeId,
  countryCode: "KR",
  pcs: [],
  address: null,
  latitude: null,
  longitude: null,
  timezone: null,
});

const ok = { status: "ok" as const, ms: 10 };

describe("wizard machine", () => {
  it("walks the step order for each mode", () => {
    expect(stepOrder("full")).toEqual(["intro", "server", "key", "store", "pc", "devices", "review"]);
    expect(stepOrder("edit")).toEqual(["server", "key", "store", "pc", "devices", "review"]);
    expect(stepOrder("keyOnly")).toEqual(["key"]);
    expect(stepOrder("devicesOnly")).toEqual(["devices"]);
    expect(initialState({ ...seed, mode: "edit" }).step).toBe("server");
    expect(initialState({ ...seed, mode: "keyOnly" }).step).toBe("key");
  });

  it("refuses NEXT until the screen's check passed", () => {
    let state = run(initialState(seed), { type: "NEXT" });
    expect(state.step).toBe("server");
    expect(reducer(state, { type: "NEXT" }).step).toBe("server");

    state = run(state, { type: "SERVER_CHECK", check: { status: "warn", ms: 5, error: { key: "Insecure", raw: null } } }, { type: "NEXT" });
    expect(state.step).toBe("key");
    expect(reducer(state, { type: "NEXT" }).step).toBe("key");
    state = run(state, { type: "KEY_CHECK", check: ok }, { type: "NEXT" });
    expect(state.step).toBe("store");

    // An existing store needs its detail loaded first.
    state = run(state, { type: "STORE_CHOICE", choice: { kind: "existing", storeId: "s1", storeName: "S1" } }, { type: "NEXT" });
    expect(state.step).toBe("store");
    state = run(state, { type: "STORE_DETAIL", detail: detail("s1") }, { type: "NEXT" });
    expect(state.step).toBe("pc");
  });

  it("keeps the inputs when going BACK, and never goes back past the first screen", () => {
    let state = run(initialState(seed), { type: "NEXT" }, { type: "SERVER_URL", baseUrl: "https://b.example" }, { type: "SERVER_CHECK", check: ok }, { type: "NEXT" });
    state = run(state, { type: "BACK" });
    expect(state.step).toBe("server");
    expect(state.server.baseUrl).toBe("https://b.example");
    expect(state.server.check.status).toBe("ok");
    expect(run(state, { type: "BACK" }, { type: "BACK" }).step).toBe("intro");
  });

  it("changing the store resets the PC, devices and created ids below it", () => {
    let state = run(
      initialState(seed),
      { type: "STORE_CHOICE", choice: { kind: "existing", storeId: "s1", storeName: "S1" } },
      { type: "STORE_DETAIL", detail: detail("s1") },
      { type: "PC_CHOICE", choice: { kind: "new", name: "PC" } },
      { type: "DEVICES_SUGGESTED", rows: { "1": { name: "A", target: { kind: "create" }, touched: false } } },
    );
    state = run(state, { type: "STORE_CHOICE", choice: { kind: "existing", storeId: "s2", storeName: "S2" } });
    expect(state.pc.choice).toBeNull();
    expect(state.devices.rows).toEqual({});
    expect(state.devices.suggested).toBe(false);
    expect(state.store.detail).toBeNull();
  });

  it("picking a different PC drops the device rows (no object of the old PC leaks); renaming the same PC keeps them", () => {
    const rows = { "1": { name: "A", target: { kind: "object" as const, objectId: "o-of-p1" }, touched: true } };
    let state = run(
      initialState(seed),
      { type: "STORE_CHOICE", choice: { kind: "existing", storeId: "s1", storeName: "S1" } },
      { type: "STORE_DETAIL", detail: detail("s1") },
      { type: "PC_CHOICE", choice: { kind: "existing", pcId: "p1", pcName: "P1", rename: "P1" } },
      { type: "DEVICES_SUGGESTED", rows },
    );

    const renamed = run(state, { type: "PC_CHOICE", choice: { kind: "existing", pcId: "p1", pcName: "P1", rename: "Counter" } });
    expect(renamed.devices.rows).toEqual(rows);
    expect(renamed.devices.suggested).toBe(true);

    state = run(state, { type: "PC_CHOICE", choice: { kind: "existing", pcId: "p2", pcName: "P2", rename: "P2" } });
    expect(state.devices).toEqual({ rows: {}, suggested: false, released: null });

    state = run(state, { type: "DEVICES_SUGGESTED", rows }, { type: "PC_CHOICE", choice: { kind: "new", name: "New" } });
    expect(state.devices).toEqual({ rows: {}, suggested: false, released: null });
  });

  it("asks before leaving a store already created on the server", () => {
    let state = run(
      initialState(seed),
      { type: "STORE_CHOICE", choice: { kind: "new", name: "New", address: "A", timezone: "", lat: "", lng: "" } },
      { type: "CREATED", patch: { storeId: "created-1" } },
    );
    state = run(state, { type: "STORE_CHOICE", choice: { kind: "existing", storeId: "s2", storeName: "S2" } });
    expect(state.store.pendingChange).toEqual({ kind: "existing", storeId: "s2", storeName: "S2" });
    expect(state.store.choice?.kind).toBe("new");
    expect(state.created.storeId).toBe("created-1");

    expect(run(state, { type: "STORE_CHANGE_CANCEL" }).store.pendingChange).toBeNull();

    state = run(state, { type: "STORE_CHANGE_CONFIRM" });
    expect(state.store.choice).toEqual({ kind: "existing", storeId: "s2", storeName: "S2" });
    expect(state.created).toEqual({ objectIds: {} });
  });

  it("re-submitting the same new store keeps what was created for it", () => {
    const draft = { kind: "new" as const, name: "New", address: "A", timezone: "", lat: "", lng: "" };
    const state = run(initialState(seed), { type: "STORE_CHOICE", choice: draft }, { type: "CREATED", patch: { storeId: "c1" } }, { type: "STORE_CHOICE", choice: { ...draft, address: "B" } });
    expect(state.store.pendingChange).toBeNull();
    expect(state.created.storeId).toBe("c1");
  });

  it("a review 바꾸기 returns to review once the later screens are still complete", () => {
    let state = run(
      initialState(seed),
      { type: "SERVER_CHECK", check: ok },
      { type: "KEY_CHECK", check: ok },
      { type: "STORE_CHOICE", choice: { kind: "existing", storeId: "s1", storeName: "S1" } },
      { type: "STORE_DETAIL", detail: detail("s1") },
      { type: "PC_CHOICE", choice: { kind: "new", name: "PC" } },
      { type: "DEVICES_SUGGESTED", rows: {} },
      { type: "GOTO", step: "pc", returnToReview: true },
    );
    expect(state.step).toBe("pc");
    state = run(state, { type: "NEXT" });
    expect(state.step).toBe("review");
    expect(state.returnToReview).toBe(false);
  });

  it("CREATED merges object ids", () => {
    const state = run(initialState(seed), { type: "CREATED", patch: { objectIds: { "1": "o1" } } }, { type: "CREATED", patch: { pcId: "p", objectIds: { "2": "o2" } } });
    expect(state.created).toEqual({ pcId: "p", objectIds: { "1": "o1", "2": "o2" } });
  });

  it("a new store finishes register-only by default; FINISH switches it; an existing store never does", () => {
    const fresh = initialState(seed);
    expect(fresh.finish).toBe("registerOnly");
    const newStore = run(fresh, {
      type: "STORE_CHOICE",
      choice: { kind: "new", name: "N", address: "A", timezone: "", lat: "", lng: "" },
    });
    expect(isRegisterOnly(newStore)).toBe(true);
    expect(isRegisterOnly(run(newStore, { type: "FINISH", finish: "connectNow" }))).toBe(false);
    const existing = run(fresh, { type: "STORE_CHOICE", choice: { kind: "existing", storeId: "s1", storeName: "S1" } });
    expect(isRegisterOnly(existing)).toBe(false);
    expect(isRegisterOnly(fresh)).toBe(false);
  });

  it("canAdvance(devices) waits for the auto-suggest", () => {
    const state = initialState({ ...seed, mode: "devicesOnly" });
    expect(canAdvance(state)).toBe(false);
    expect(canAdvance(reducer(state, { type: "DEVICES_SUGGESTED", rows: {} }))).toBe(true);
  });
});

describe("assignTarget", () => {
  const rows = {
    "1": { name: "A", target: { kind: "object" as const, objectId: "o1" }, touched: false },
    "2": { name: "B", target: { kind: "none" as const }, touched: false },
  };

  it("marks the row touched and releases another device holding the same object", () => {
    const result = assignTarget(rows, 2, { kind: "object", objectId: "o1" });
    expect(result.rows["2"]).toEqual({ name: "B", target: { kind: "object", objectId: "o1" }, touched: true });
    expect(result.rows["1"].target).toEqual({ kind: "none" });
    expect(result.released).toBe(1);
  });

  it("releases nothing for create/none", () => {
    expect(assignTarget(rows, 2, { kind: "create" }).released).toBeNull();
  });
});

describe("new objet names (새로 만들기)", () => {
  const create = (newName?: string): DeviceRow => ({
    name: "",
    target: { kind: "create" },
    touched: false,
    ...(newName !== undefined ? { newName } : {}),
  });

  /** On the devices step of an existing PC that already has objet "Arm 01". */
  function atDevices(rows: Record<string, DeviceRow>): WizardState {
    const base = initialState(seed);
    return {
      ...base,
      step: "devices",
      store: {
        ...base.store,
        choice: { kind: "existing", storeId: "s1", storeName: "S1" },
        detail: { ...detail("s1"), pcs: [{ pcId: "p1", pcName: "PC", swVersion: null, objects: [{ objectId: "o1", objectName: "Arm 01" }] }] },
      },
      pc: { choice: { kind: "existing", pcId: "p1", pcName: "PC", rename: "PC" } },
      devices: { rows, suggested: true, released: null },
    };
  }

  it("newObjectName trims, and is empty while unset", () => {
    expect(newObjectName(create("  장치 1 "))).toBe("장치 1");
    expect(newObjectName(create())).toBe("");
  });

  it("flags unset, blank, an objet already on the PC, and a repeat of an earlier row (normalized)", () => {
    const state = atDevices({
      "1": create(),
      "2": create("   "),
      "3": create("arm-01"),
      "4": create("Head"),
      "5": create(" head "),
      "6": { name: "", target: { kind: "none" }, newName: "", touched: false },
    });
    expect(newNameIssues(state)).toEqual({ "1": "pending", "2": "blank", "3": "duplicate", "5": "duplicateRow" });
    expect(canAdvance(state)).toBe(false);
    expect(run(state, { type: "NEXT" }).step).toBe("devices");
  });

  it("valid unique names advance; a new PC has no existing objets to clash with", () => {
    const state = atDevices({ "1": create("Arm 02"), "2": create("Head") });
    expect(newNameIssues(state)).toEqual({});
    expect(run(state, { type: "NEXT" }).step).toBe("review");

    const newPc = { ...atDevices({ "1": create("Arm 01") }), pc: { choice: { kind: "new" as const, name: "PC 2" } } };
    expect(newNameIssues(newPc)).toEqual({});
  });

  it("DEVICE_NEW_NAME stores the typed text and marks the row touched; defaults fill only rows without a name", () => {
    const state = atDevices({ "1": create(), "2": create("Kept") });
    const filled = run(state, { type: "DEVICE_NEW_NAME_DEFAULTS", names: { "1": "장치 1", "2": "장치 2", "9": "nobody" } });
    expect(filled.devices.rows["1"]).toEqual({ ...create("장치 1") });
    expect(filled.devices.rows["2"].newName).toBe("Kept");
    expect(filled.devices.rows["9"]).toBeUndefined();

    const typed = run(filled, { type: "DEVICE_NEW_NAME", deviceId: 1, name: " " });
    expect(typed.devices.rows["1"]).toMatchObject({ newName: " ", touched: true });
    expect(newNameIssues(typed)).toEqual({ "1": "blank" });
    // Switching away and back keeps the typed name.
    const back = run(typed, { type: "DEVICE_TARGET", deviceId: 1, target: { kind: "none" } }, { type: "DEVICE_TARGET", deviceId: 1, target: { kind: "create" } });
    expect(back.devices.rows["1"].newName).toBe(" ");
  });
});
