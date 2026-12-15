import { beforeEach, describe, expect, it } from "vitest";
import { initialState, reducer, type WizardState } from "./machine";
import { clearProgress, loadProgress, MAX_AGE_MS, restoreState, saveProgress, serialize, STORAGE_KEY } from "./persistence";

function sample(): WizardState {
  let state = initialState({ mode: "full", baseUrl: "https://a.example", country: "KR", syncEnabled: false, apiKeyPresent: true });
  state = reducer(state, { type: "NEXT" });
  state = reducer(state, { type: "SERVER_CHECK", check: { status: "ok", ms: 3 } });
  state = reducer(state, { type: "KEY_CHECK", check: { status: "ok", ms: null } });
  state = reducer(state, { type: "STORE_CHOICE", choice: { kind: "existing", storeId: "s1", storeName: "S1" } });
  state = reducer(state, {
    type: "STORE_DETAIL",
    detail: { storeId: "s1", storeName: "S1", countryCode: "KR", pcs: [], address: "secret-address", latitude: null, longitude: null, timezone: null },
  });
  state = reducer(state, { type: "PC_CHOICE", choice: { kind: "new", name: "PC 1" } });
  state = reducer(state, { type: "DEVICES_SUGGESTED", rows: { "3": { name: "Arm", target: { kind: "create" }, touched: true } } });
  state = reducer(state, { type: "CREATED", patch: { pcId: "p1", objectIds: { "3": "o3" } } });
  return state;
}

describe("wizard persistence", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("writes only whitelisted fields — no key, bearer, check results or store detail", () => {
    saveProgress(sample(), 1000);
    const text = localStorage.getItem(STORAGE_KEY) ?? "";
    expect(text).not.toBe("");
    for (const forbidden of ["apiKey", "bearer", "Bearer", "check", "detail", "secret-address"]) {
      expect(text).not.toContain(forbidden);
    }
    expect(Object.keys(JSON.parse(text)).sort()).toEqual(
      ["baseUrl", "country", "created", "devicesSuggested", "finish", "keyChoice", "mode", "pcChoice", "rows", "savedAt", "step", "storeChoice", "syncEnabled", "v"].sort(),
    );
  });

  it("round-trips the choices; checks come back idle and the detail empty", () => {
    const state = sample();
    saveProgress(state, 1000);
    const restored = restoreState(loadProgress(2000)!);
    expect(restored.step).toBe(state.step);
    expect(restored.store.choice).toEqual(state.store.choice);
    expect(restored.pc.choice).toEqual(state.pc.choice);
    expect(restored.devices.rows).toEqual(state.devices.rows);
    expect(restored.created).toEqual(state.created);
    expect(restored.sync.enabled).toBe(false);
    expect(restored.server.check.status).toBe("idle");
    expect(restored.key.check.status).toBe("idle");
    expect(restored.store.detail).toBeNull();
  });

  it("round-trips the new-store finish choice; older progress without it loads as register only", () => {
    saveProgress({ ...sample(), finish: "connectNow" }, 1000);
    expect(restoreState(loadProgress(2000)!).finish).toBe("connectNow");
    saveProgress(sample(), 1000);
    expect(restoreState(loadProgress(2000)!).finish).toBe("registerOnly");

    const old: Partial<ReturnType<typeof serialize>> = serialize({ ...sample(), finish: "connectNow" }, 1000);
    delete old.finish;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(old));
    const loaded = loadProgress(2000);
    expect(loaded).not.toBeNull();
    expect(restoreState(loaded!).finish).toBe("registerOnly");
  });

  it("round-trips a typed new objet name; older rows without one load with none (the default is filled in later)", () => {
    const named = reducer(sample(), { type: "DEVICE_NEW_NAME", deviceId: 3, name: " Left arm " });
    saveProgress(named, 1000);
    expect(restoreState(loadProgress(2000)!).devices.rows["3"]).toEqual({
      name: "Arm",
      target: { kind: "create" },
      newName: " Left arm ",
      touched: true,
    });

    const old = serialize(sample(), 1000);
    expect(old.rows["3"]).not.toHaveProperty("newName");
    localStorage.setItem(STORAGE_KEY, JSON.stringify(old));
    const restored = restoreState(loadProgress(2000)!);
    expect(restored.devices.rows["3"]).toEqual({ name: "Arm", target: { kind: "create" }, touched: true });
    expect(restored.devices.rows["3"].newName).toBeUndefined();
  });

  it("a run cut off mid-commit resumes at review", () => {
    expect(serialize({ ...sample(), step: "commit" }).step).toBe("review");
  });

  it("drops progress older than 7 days", () => {
    saveProgress(sample(), 1000);
    expect(loadProgress(1000 + MAX_AGE_MS + 1)).toBeNull();
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  it("drops another schema version and corrupt JSON", () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...serialize(sample(), 1000), v: 99 }));
    expect(loadProgress(1000)).toBeNull();
    localStorage.setItem(STORAGE_KEY, "{not json");
    expect(loadProgress(1000)).toBeNull();
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  it("does not save the intro, done, or single-screen modes; clearProgress removes it", () => {
    saveProgress(initialState({ mode: "full", baseUrl: "", country: "KR", syncEnabled: true, apiKeyPresent: false }));
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
    saveProgress({ ...sample(), mode: "keyOnly" });
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
    saveProgress({ ...sample(), step: "done" });
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
    saveProgress(sample());
    clearProgress();
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
  });
});
