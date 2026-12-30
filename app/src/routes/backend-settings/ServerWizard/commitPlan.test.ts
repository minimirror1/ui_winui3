import { describe, expect, it, vi } from "vitest";
import type { BackendSettingsDto } from "@/ipc/BackendSettingsDto";
import {
  buildCommitPlan,
  buildMappingsOnlyDto,
  buildObjectRequest,
  buildSettingsDto,
  buildStoreRequest,
  newStoreTimeZone,
  createdObjetNames,
  linkedObjetNames,
} from "./commitPlan";
import { initialState, type WizardState } from "./machine";

const base = initialState({ mode: "full", baseUrl: "https://a.example", country: "KR", syncEnabled: true, apiKeyPresent: true });

function newEverything(): WizardState {
  return {
    ...base,
    store: { ...base.store, choice: { kind: "new", name: " Dosan ", address: "Seoul", timezone: "Asia/Seoul", lat: "", lng: "127.5" } },
    pc: { choice: { kind: "new", name: "PC 1" } },
    devices: {
      rows: {
        "2": { name: "", target: { kind: "create" }, newName: " Head ", touched: true },
        "1": { name: "Arm", target: { kind: "create" }, newName: "Arm", touched: false },
        "3": { name: "Tail", target: { kind: "none" }, touched: false },
      },
      suggested: true,
      released: null,
    },
    finish: "connectNow",
  };
}

const savedSettings: BackendSettingsDto = {
  isSyncEnabled: false,
  baseUrl: "https://old.example",
  bearerToken: "keep-bearer",
  storeId: "",
  storeName: "",
  storeCountryCode: "",
  pcId: "",
  pcName: "",
  softwareVersion: "1.1.20",
  deviceObjectMappings: [{ deviceId: 7, objectId: "old" }],
  serverObjects: [],
  syncIntervalSeconds: 5,
};

describe("buildCommitPlan", () => {
  it("new store + new PC + two new objects, connect now → five items in order", () => {
    expect(buildCommitPlan(newEverything())).toEqual([
      { action: "createStore", done: false },
      { action: "createPc", done: false },
      { action: "createObjects", done: false, total: 2, doneCount: 0 },
      { action: "save", done: false },
      { action: "verify", done: false },
    ]);
  });

  it("new store, register only (the default) → just the store and the PC: no objects, save or check", () => {
    const state: WizardState = { ...newEverything(), finish: base.finish };
    expect(base.finish).toBe("registerOnly");
    expect(buildCommitPlan(state)).toEqual([
      { action: "createStore", done: false },
      { action: "createPc", done: false },
    ]);
    // A resumed run still skips what exists, and a finished one has nothing left to do.
    expect(buildCommitPlan({ ...state, created: { storeId: "s", objectIds: {} } })).toEqual([
      { action: "createStore", done: true },
      { action: "createPc", done: false },
    ]);
    expect(buildCommitPlan({ ...state, created: { storeId: "s", pcId: "p", objectIds: {} } }).every((item) => item.done)).toBe(true);
  });

  it("an existing store ignores the finish choice and always connects", () => {
    const state: WizardState = {
      ...newEverything(),
      store: { ...base.store, choice: { kind: "existing", storeId: "s1", storeName: "S1" } },
      finish: "registerOnly",
    };
    expect(buildCommitPlan(state).map((item) => item.action)).toEqual(["createPc", "createObjects", "save", "verify"]);
  });

  it("marks what `created` already holds as done", () => {
    const state = { ...newEverything(), created: { storeId: "s", pcId: "p", objectIds: { "1": "o1" } } };
    const plan = buildCommitPlan(state);
    expect(plan[0]).toEqual({ action: "createStore", done: true });
    expect(plan[1]).toEqual({ action: "createPc", done: true });
    expect(plan[2]).toEqual({ action: "createObjects", done: false, total: 2, doneCount: 1 });
  });

  it("existing store/PC with a new name → update_pc; no mappings to create → no object item", () => {
    const state: WizardState = {
      ...base,
      store: { ...base.store, choice: { kind: "existing", storeId: "s1", storeName: "S1" } },
      pc: { choice: { kind: "existing", pcId: "p1", pcName: "Old", rename: "New" } },
    };
    expect(buildCommitPlan(state).map((item) => item.action)).toEqual(["updatePc", "save", "verify"]);
    const unchanged = { ...state, pc: { choice: { kind: "existing" as const, pcId: "p1", pcName: "Old", rename: "Old" } } };
    expect(buildCommitPlan(unchanged).map((item) => item.action)).toEqual(["save", "verify"]);
  });
});

describe("request builders", () => {
  it("a new store sends blank coordinates as 0 and 09:00–18:00 every day", () => {
    const choice = newEverything().store.choice;
    if (choice?.kind !== "new") {
      throw new Error("fixture");
    }
    const request = buildStoreRequest(choice, "KR");
    expect(request).toMatchObject({ storeName: "Dosan", countryCode: "KR", address: "Seoul", latitude: 0, longitude: 127.5, timezone: "Asia/Seoul" });
    expect(request.operateTimes).toHaveLength(7);
    expect(request.operateTimes[0]).toEqual({ dayOfWeek: "MON", openTime: "09:00", closeTime: "18:00" });
  });

  it("a new store's name is trimmed and its inner whitespace runs collapse to one space", () => {
    const name = "  Seongsu \t  Flagship\u3000\u3000Store ";
    const choice = { kind: "new" as const, name, address: "Seoul", timezone: "Asia/Seoul", lat: "", lng: "" };
    expect(buildStoreRequest(choice, "KR").storeName).toBe("Seongsu Flagship Store");
    const state: WizardState = { ...newEverything(), store: { ...base.store, choice } };
    expect(buildSettingsDto(savedSettings, state).storeName).toBe("Seongsu Flagship Store");
  });

  it("an existing store's name is saved as the server has it", () => {
    const state: WizardState = {
      ...newEverything(),
      store: { ...base.store, choice: { kind: "existing", storeId: "s1", storeName: "Costa  Mesa " } },
    };
    expect(buildSettingsDto(savedSettings, state).storeName).toBe("Costa  Mesa ");
  });

  it.each([
    ["-7", "Asia/Tokyo"],
    ["+09:00", "Asia/Tokyo"],
    ["", "Asia/Tokyo"],
    ["UTC", "Asia/Tokyo"],
    ["Mars/Olympus", "Asia/Tokyo"],
    [" asia/seoul ", "Asia/Seoul"],
    ["Asia/Calcutta", "Asia/Kolkata"],
  ])("a new store never sends a non-catalog time zone: %j → %s", (timezone, sent) => {
    vi.stubEnv("TZ", "Asia/Tokyo");
    const choice = { kind: "new" as const, name: "Dosan", address: "Seoul", timezone, lat: "", lng: "" };
    expect(buildStoreRequest(choice, "KR").timezone).toBe(sent);
    vi.unstubAllEnvs();
  });

  it("falls back to the PING zone, then Seoul, when the PC's zone is not in the catalog", () => {
    vi.stubEnv("TZ", "UTC");
    expect(newStoreTimeZone("-7", "Europe/London")).toBe("Europe/London");
    expect(newStoreTimeZone("-7", "UTC")).toBe("Asia/Seoul");
    expect(newStoreTimeZone("-7")).toBe("Asia/Seoul");
    vi.unstubAllEnvs();
  });

  it("a new object's name is sent trimmed", () => {
    expect(buildObjectRequest(1, "  장치 1 ").objectName).toBe("장치 1");
  });

  it("a new object uses the device number as board id", () => {
    expect(buildObjectRequest(4, "Arm")).toEqual({
      objectName: "Arm",
      objectOperationTime: { startTime: "09:00", endTime: "18:00" },
      scheduleFlag: false,
      firmwareVersion: { boardId: "4", boardType: "ACC", version: "unknown" },
      operationStatus: "PLAY",
    });
  });
});

describe("buildSettingsDto", () => {
  it("folds the wizard's choices and created ids into the saved settings, keeping the rest", () => {
    const state = { ...newEverything(), created: { storeId: "s-new", pcId: "p-new", objectIds: { "1": "o1", "2": "o2" } } };
    expect(buildSettingsDto(savedSettings, state)).toEqual({
      ...savedSettings,
      isSyncEnabled: true,
      baseUrl: "https://a.example",
      storeId: "s-new",
      storeName: "Dosan",
      storeCountryCode: "KR",
      pcId: "p-new",
      pcName: "PC 1",
      deviceObjectMappings: [
        { deviceId: 1, objectId: "o1" },
        { deviceId: 2, objectId: "o2" },
      ],
      serverObjects: [
        { objectId: "o1", objectName: "Arm" },
        { objectId: "o2", objectName: "Head" },
      ],
    });
  });

  it("devices-only mode changes just the mappings", () => {
    const state: WizardState = {
      ...base,
      mode: "devicesOnly",
      devices: { rows: { "5": { name: "A", target: { kind: "object", objectId: "x" } , touched: true }, "6": { name: "B", target: { kind: "none" }, touched: false } }, suggested: true, released: null },
    };
    expect(buildMappingsOnlyDto(savedSettings, state)).toEqual({ ...savedSettings, deviceObjectMappings: [{ deviceId: 5, objectId: "x" }] });
  });
});

describe("createdObjetNames", () => {
  it("lists created objets with their trimmed typed names, skipping ones not created yet", () => {
    const state = { ...newEverything(), created: { objectIds: { "2": "o2" } } };
    expect(createdObjetNames(state)).toEqual([{ deviceId: 2, objetName: "Head" }]);
  });
});

describe("linkedObjetNames", () => {
  it("lists only devices linked to an existing objet, with that objet's name", () => {
    const state: WizardState = {
      ...base,
      devices: {
        rows: {
          "1": { name: "Arm", target: { kind: "object", objectId: "o1" }, touched: false },
          "2": { name: "Head", target: { kind: "create" }, touched: false },
          "3": { name: "Tail", target: { kind: "none" }, touched: false },
          "4": { name: "Leg", target: { kind: "object", objectId: "o-unknown" }, touched: true },
        },
        suggested: true,
        released: null,
      },
    };
    expect(linkedObjetNames(state, [{ objectId: "o1", objectName: "글로시헤드 LLM" }])).toEqual([
      { deviceId: 1, objetName: "글로시헤드 LLM" },
      { deviceId: 4, objetName: undefined },
    ]);
  });
});
