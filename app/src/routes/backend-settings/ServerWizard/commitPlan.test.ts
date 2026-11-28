import { describe, expect, it } from "vitest";
import type { BackendSettingsDto } from "@/ipc/BackendSettingsDto";
import { buildCommitPlan, buildMappingsOnlyDto, buildObjectRequest, buildSettingsDto, buildStoreRequest } from "./commitPlan";
import { initialState, type WizardState } from "./machine";

const base = initialState({ mode: "full", baseUrl: "https://a.example", country: "KR", syncEnabled: true, apiKeyPresent: true });

function newEverything(): WizardState {
  return {
    ...base,
    store: { ...base.store, choice: { kind: "new", name: " Dosan ", address: "Seoul", timezone: "Asia/Seoul", lat: "", lng: "127.5" } },
    pc: { choice: { kind: "new", name: "PC 1" } },
    devices: {
      rows: {
        "2": { name: "Head", target: { kind: "create" }, touched: false },
        "1": { name: "Arm", target: { kind: "create" }, touched: false },
        "3": { name: "Tail", target: { kind: "none" }, touched: false },
      },
      suggested: true,
      released: null,
    },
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
  it("new store + new PC + two new objects → five items in order", () => {
    expect(buildCommitPlan(newEverything())).toEqual([
      { action: "createStore", done: false },
      { action: "createPc", done: false },
      { action: "createObjects", done: false, total: 2, doneCount: 0 },
      { action: "save", done: false },
      { action: "verify", done: false },
    ]);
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
