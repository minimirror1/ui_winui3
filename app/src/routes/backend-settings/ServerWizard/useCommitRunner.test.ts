import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { useCallback, useReducer } from "react";
import {
  backendConnectionTestQuiet,
  backendCreateObject,
  backendCreatePc,
  backendCreateStore,
  backendSaveSettingsQuiet,
  backendUpdatePc,
} from "@/ipc/backend";
import type { BackendConnectionTestReportDto } from "@/ipc/BackendConnectionTestReportDto";
import type { BackendStoreCreateResponseDto } from "@/ipc/BackendStoreCreateResponseDto";
import { applyStoreRegionDefault } from "@/lib/storeRegionDefault";
import { backendSettingsInitialState, useBackendSettingsStore } from "@/stores/backendSettingsStore";
import { useSavedDevicesStore } from "@/stores/savedDevicesStore";
import { deferred } from "@/test/fixtures";
import { DEFAULT_BASE_URL } from "./constants";
import { initialState, reducer, type WizardEvent, type WizardState } from "./machine";
import { STORAGE_KEY } from "./persistence";
import { useCommitRunner } from "./useCommitRunner";

vi.mock("@/ipc/backend", () => ({
  backendConnectionTestQuiet: vi.fn(),
  backendCreateObject: vi.fn(),
  backendCreatePc: vi.fn(),
  backendCreateStore: vi.fn(),
  backendSaveSettingsQuiet: vi.fn(),
  backendUpdatePc: vi.fn(),
}));
vi.mock("@/lib/storeRegionDefault", () => ({ applyStoreRegionDefault: vi.fn(async () => null) }));

const createStore = vi.mocked(backendCreateStore);
const createPc = vi.mocked(backendCreatePc);
const updatePc = vi.mocked(backendUpdatePc);
const createObject = vi.mocked(backendCreateObject);
const saveQuiet = vi.mocked(backendSaveSettingsQuiet);
const connTest = vi.mocked(backendConnectionTestQuiet);
const regionDefault = vi.mocked(applyStoreRegionDefault);

const report = (overall: BackendConnectionTestReportDto["overall"]) => ({ overall }) as BackendConnectionTestReportDto;

/** A new store + new PC + two devices to create, connecting right away. */
function newStoreRun(overrides: Partial<WizardState> = {}): WizardState {
  const base = initialState({ mode: "full", baseUrl: DEFAULT_BASE_URL, country: "KR", syncEnabled: true, apiKeyPresent: true });
  return {
    ...base,
    step: "review",
    store: { ...base.store, choice: { kind: "new", name: "Seongsu", address: "Seoul", timezone: "Asia/Seoul", lat: "", lng: "" } },
    pc: { choice: { kind: "new", name: "Counter" } },
    devices: {
      rows: {
        // Unmapped scanned devices have no name; the objet name is the one typed on the Devices step.
        "1": { name: "", target: { kind: "create" }, newName: "Arm", touched: false },
        "2": { name: "", target: { kind: "create" }, newName: "  Head ", touched: true },
      },
      suggested: true,
      released: null,
    },
    finish: "connectNow",
    ...overrides,
  };
}

/** An existing store and PC whose name changes; no devices to create. */
function renameRun(): WizardState {
  const base = newStoreRun();
  return {
    ...base,
    store: { ...base.store, choice: { kind: "existing", storeId: "s1", storeName: "Dosan" } },
    pc: { choice: { kind: "existing", pcId: "p1", pcName: "Old", rename: "Front" } },
    devices: { rows: {}, suggested: true, released: null },
  };
}

let events: WizardEvent[];
let applyObjetNames: ReturnType<typeof vi.fn>;

/** The hook behind the real reducer, as `ServerWizard` mounts it, with every dispatch recorded. */
function renderRunner(seed: WizardState) {
  return renderHook(() => {
    const [state, dispatch] = useReducer(reducer, seed);
    const logged = useCallback((event: WizardEvent) => {
      events.push(event);
      dispatch(event);
    }, []);
    return { state, ...useCommitRunner(state, logged) };
  });
}

const saved = () => JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
const types = () => events.map((event) => event.type);

beforeEach(() => {
  events = [];
  localStorage.clear();
  vi.clearAllMocks();
  applyObjetNames = vi.fn(async () => {});
  useSavedDevicesStore.setState({ applyObjetNames });
  useBackendSettingsStore.setState({ ...backendSettingsInitialState, softwareVersion: "1.1.20" });
  createStore.mockResolvedValue({ id: "store-new", storeName: "Seongsu" });
  createPc.mockResolvedValue({ storeId: "store-new", pcId: "pc-new" });
  updatePc.mockResolvedValue({ success: true, message: "" });
  createObject.mockResolvedValueOnce({ objectId: "obj-1" }).mockResolvedValueOnce({ objectId: "obj-2" });
  saveQuiet.mockImplementation(async (settings) => ({ settings, pcSyncOk: null, pcSyncMessage: null }));
  connTest.mockResolvedValue(report("Pass"));
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("useCommitRunner", () => {
  it("starts idle and calls nothing until run", () => {
    const { result } = renderRunner(newStoreRun());

    expect(result.current.runner).toEqual({ items: [], statuses: {}, objectsDone: 0, running: false, failure: null, verify: null });
    expect(createStore).not.toHaveBeenCalled();
    expect(events).toEqual([]);
  });

  it("runs every step in order and finishes: done statuses, verify ok, COMMIT_DONE, progress cleared", async () => {
    const { result } = renderRunner(newStoreRun());

    await act(() => result.current.run());

    const order = [createStore, createPc, createObject, saveQuiet, connTest].map((mock) => mock.mock.invocationCallOrder[0]);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(result.current.runner).toMatchObject({
      statuses: { createStore: "done", createPc: "done", createObjects: "done", save: "done", verify: "done" },
      objectsDone: 2,
      running: false,
      failure: null,
      verify: "ok",
    });
    expect(result.current.runner.items.map((item) => item.action)).toEqual(["createStore", "createPc", "createObjects", "save", "verify"]);
    expect(types()[0]).toBe("COMMIT_START");
    expect(types().at(-1)).toBe("COMMIT_DONE");
    expect(result.current.state.step).toBe("done");
    expect(result.current.state.created).toEqual({ storeId: "store-new", pcId: "pc-new", objectIds: { "1": "obj-1", "2": "obj-2" } });
    expect(createPc).toHaveBeenCalledWith("store-new", { pcName: "Counter", swVersion: "1.1.20" });
    expect(createObject.mock.calls.map(([store, pc]) => [store, pc])).toEqual([
      ["store-new", "pc-new"],
      ["store-new", "pc-new"],
    ]);
    // The saved settings land in the shared store, and their store's region becomes the default.
    expect(useBackendSettingsStore.getState()).toMatchObject({ storeId: "store-new", pcId: "pc-new", storeName: "Seongsu" });
    expect(regionDefault).toHaveBeenCalledWith({ storeId: "store-new", fallbackCountry: "KR" });
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  it("reports progress item by item while it runs", async () => {
    const store = deferred<BackendStoreCreateResponseDto>();
    createStore.mockReturnValueOnce(store.promise);
    const { result } = renderRunner(newStoreRun());

    let done: Promise<void> = Promise.resolve();
    act(() => {
      done = result.current.run();
    });

    expect(result.current.runner.running).toBe(true);
    expect(result.current.runner.statuses).toEqual({
      createStore: "running",
      createPc: "pending",
      createObjects: "pending",
      save: "pending",
      verify: "pending",
    });
    expect(result.current.state.step).toBe("commit");
    expect(createPc).not.toHaveBeenCalled();

    await act(async () => {
      store.resolve({ id: "store-new", storeName: "Seongsu" });
      await done;
    });
    expect(result.current.runner.running).toBe(false);
  });

  it("counts created objects one by one", async () => {
    const second = deferred<{ objectId: string }>();
    createObject.mockReset();
    createObject.mockResolvedValueOnce({ objectId: "obj-1" }).mockReturnValueOnce(second.promise);
    const { result } = renderRunner(newStoreRun());

    let done: Promise<void> = Promise.resolve();
    act(() => {
      done = result.current.run();
    });
    await waitFor(() => expect(result.current.runner.objectsDone).toBe(1));
    expect(result.current.runner.statuses.createObjects).toBe("running");

    await act(async () => {
      second.resolve({ objectId: "obj-2" });
      await done;
    });
    expect(result.current.runner.objectsDone).toBe(2);
  });

  it("stops at the first failure, naming the step; later steps stay pending and what was created is kept", async () => {
    createPc.mockRejectedValueOnce('{"errorCode":"CONFLICT","message":"duplicate pc"}');
    const { result } = renderRunner(newStoreRun());

    await act(() => result.current.run());

    expect(result.current.runner).toMatchObject({
      running: false,
      statuses: { createStore: "done", createPc: "error", createObjects: "pending", save: "pending", verify: "pending" },
      failure: { action: "createPc", error: { key: "Conflict" } },
      verify: null,
    });
    expect(createObject).not.toHaveBeenCalled();
    expect(saveQuiet).not.toHaveBeenCalled();
    expect(types()).not.toContain("COMMIT_DONE");
    expect(result.current.state.step).toBe("commit");
    // The created store is persisted, so a restart resumes instead of creating it again.
    expect(saved().created.storeId).toBe("store-new");
    expect(regionDefault).not.toHaveBeenCalled();
  });

  it("run again resumes after the failure: done steps are skipped, the failed one reruns", async () => {
    createPc.mockRejectedValueOnce("operation timed out");
    const { result } = renderRunner(newStoreRun());
    await act(() => result.current.run());
    expect(result.current.runner.failure?.action).toBe("createPc");

    let retry: Promise<void> = Promise.resolve();
    act(() => {
      retry = result.current.run();
    });
    // The retry starts clean, with the store already marked done.
    expect(result.current.runner).toMatchObject({ failure: null, running: true });
    expect(result.current.runner.items[0]).toEqual({ action: "createStore", done: true });
    await act(() => retry);

    expect(createStore).toHaveBeenCalledTimes(1);
    expect(createPc).toHaveBeenCalledTimes(2);
    expect(result.current.runner.statuses).toMatchObject({ createStore: "done", createPc: "done", verify: "done" });
    expect(result.current.state.step).toBe("done");
  });

  it("a failure halfway through the objects retries only the missing ones", async () => {
    createObject.mockReset();
    createObject.mockResolvedValueOnce({ objectId: "obj-1" }).mockRejectedValueOnce("<html>502 Bad Gateway</html>");
    const { result } = renderRunner(newStoreRun());
    await act(() => result.current.run());
    expect(result.current.runner).toMatchObject({ objectsDone: 1, failure: { action: "createObjects", error: { key: "Server" } } });

    createObject.mockResolvedValueOnce({ objectId: "obj-2" });
    let retry: Promise<void> = Promise.resolve();
    act(() => {
      retry = result.current.run();
    });
    expect(result.current.runner.objectsDone).toBe(1);
    await act(() => retry);

    expect(createObject).toHaveBeenCalledTimes(3);
    expect(createObject.mock.calls[2][2]).toMatchObject({ objectName: "Head" });
    expect(result.current.state.created.objectIds).toEqual({ "1": "obj-1", "2": "obj-2" });
    expect(saveQuiet).toHaveBeenLastCalledWith(
      expect.objectContaining({
        deviceObjectMappings: [
          { deviceId: 1, objectId: "obj-1" },
          { deviceId: 2, objectId: "obj-2" },
        ],
      }),
    );
  });

  it("creates objets with the typed names (trimmed), caches them under those names, and writes them into the saved list", async () => {
    const { result } = renderRunner(newStoreRun());
    await act(() => result.current.run());

    expect(createObject.mock.calls.map((call) => call[2].objectName)).toEqual(["Arm", "Head"]);
    expect(saveQuiet).toHaveBeenLastCalledWith(
      expect.objectContaining({
        serverObjects: [
          { objectId: "obj-1", objectName: "Arm" },
          { objectId: "obj-2", objectName: "Head" },
        ],
      }),
    );
    expect(applyObjetNames).toHaveBeenCalledWith([
      { deviceId: 1, objetName: "Arm" },
      { deviceId: 2, objetName: "Head" },
    ]);
    expect(saveQuiet.mock.invocationCallOrder[0]).toBeLessThan(applyObjetNames.mock.invocationCallOrder[0]);
  });

  it("a 400 on an objet stops with BadRequest (raw text kept); the retry creates only the missing one", async () => {
    createObject.mockReset();
    createObject
      .mockResolvedValueOnce({ objectId: "obj-1" })
      .mockRejectedValueOnce('HTTP 400: {"message":"object_name rejected"}')
      .mockResolvedValueOnce({ objectId: "obj-2" });
    const { result } = renderRunner(newStoreRun());
    await act(() => result.current.run());
    expect(result.current.runner.failure).toEqual({
      action: "createObjects",
      error: { key: "BadRequest", raw: 'HTTP 400: {"message":"object_name rejected"}' },
    });

    await act(() => result.current.run());
    expect(createObject).toHaveBeenCalledTimes(3);
    expect(createObject.mock.calls[2][2]).toMatchObject({ objectName: "Head", firmwareVersion: { boardId: "2" } });
    expect(result.current.state.step).toBe("done");
  });

  it("offline: fails on the first step without calling the server", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const { result } = renderRunner(newStoreRun());

    await act(() => result.current.run());

    expect(result.current.runner).toMatchObject({
      running: false,
      statuses: { createStore: "error", createPc: "pending" },
      failure: { action: "createStore", error: { key: "Offline", raw: null } },
    });
    expect(createStore).not.toHaveBeenCalled();
  });

  it("a rename the server refuses fails the updatePc step with its message", async () => {
    updatePc.mockResolvedValueOnce({ success: false, message: "403 Forbidden" });
    const { result } = renderRunner(renameRun());

    await act(() => result.current.run());

    expect(result.current.runner.items.map((item) => item.action)).toEqual(["updatePc", "save", "verify"]);
    expect(updatePc).toHaveBeenCalledWith("s1", "p1", { pcName: "Front", swVersion: "1.1.20" });
    expect(result.current.runner.failure).toMatchObject({ action: "updatePc", error: { key: "Forbidden" } });
    expect(saveQuiet).not.toHaveBeenCalled();
  });

  it("a failing or non-passing final check still finishes, as a warning", async () => {
    connTest.mockRejectedValueOnce(new Error("boom"));
    const first = renderRunner(renameRun());
    await act(() => first.result.current.run());
    expect(first.result.current.runner).toMatchObject({ verify: "warn", failure: null, statuses: { verify: "done" } });
    expect(first.result.current.state.step).toBe("done");

    connTest.mockResolvedValueOnce(report("Warn"));
    const second = renderRunner(renameRun());
    await act(() => second.result.current.run());
    expect(second.result.current.runner.verify).toBe("warn");
  });

  it("the save step writes linked existing objets' names into the saved-devices list", async () => {
    const base = renameRun();
    const { result } = renderRunner({
      ...base,
      store: {
        ...base.store,
        detail: {
          storeId: "s1",
          storeName: "Dosan",
          countryCode: "KR",
          address: null,
          latitude: null,
          longitude: null,
          timezone: null,
          pcs: [{ pcId: "p1", pcName: "Old", swVersion: null, objects: [{ objectId: "o-head", objectName: "글로시헤드 LLM" }] }],
        },
      },
      devices: {
        rows: {
          "1": { name: "", target: { kind: "object", objectId: "o-head" }, touched: false },
          "2": { name: "Tail", target: { kind: "none" }, touched: false },
        },
        suggested: true,
        released: null,
      },
    });

    await act(() => result.current.run());

    expect(applyObjetNames).toHaveBeenCalledWith([{ deviceId: 1, objetName: "글로시헤드 LLM" }]);
    expect(saveQuiet.mock.invocationCallOrder[0]).toBeLessThan(applyObjetNames.mock.invocationCallOrder[0]);
    expect(result.current.state.step).toBe("done");
  });

  it("register-only (new store default) creates the store and PC, then stops: no objects, save, check or region default", async () => {
    const { result } = renderRunner(newStoreRun({ finish: "registerOnly" }));

    await act(() => result.current.run());

    expect(result.current.runner.items.map((item) => item.action)).toEqual(["createStore", "createPc"]);
    expect(createObject).not.toHaveBeenCalled();
    expect(saveQuiet).not.toHaveBeenCalled();
    expect(connTest).not.toHaveBeenCalled();
    expect(regionDefault).not.toHaveBeenCalled();
    expect(applyObjetNames).not.toHaveBeenCalled();
    expect(types().at(-1)).toBe("COMMIT_DONE");
    expect(useBackendSettingsStore.getState().storeId).toBe("");
  });

  it("unmounting mid-run raises no React warning; there is no cancel — the server writes finish (resume, not rollback)", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const store = deferred<BackendStoreCreateResponseDto>();
    createStore.mockReturnValueOnce(store.promise);
    const { result, unmount } = renderRunner(newStoreRun());

    let done: Promise<void> = Promise.resolve();
    act(() => {
      done = result.current.run();
    });
    unmount();
    await act(async () => {
      store.resolve({ id: "store-new", storeName: "Seongsu" });
      await done;
    });

    expect(errors).not.toHaveBeenCalled();
    expect(createPc).toHaveBeenCalledTimes(1);
    expect(saveQuiet).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
  });
});
