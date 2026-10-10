import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { selectBatchProgressValue, useOperatingHoursStore } from "./operatingHoursStore";
import type { OperatingHoursCompareResultDto } from "@/ipc/OperatingHoursCompareResultDto";
import type { OperatingHoursDeviceReadDto } from "@/ipc/OperatingHoursDeviceReadDto";
import type { OperatingHoursLoadResultDto } from "@/ipc/OperatingHoursLoadResultDto";
import type { OperatingHoursScheduleDto } from "@/ipc/OperatingHoursScheduleDto";
import type { OperatingHoursWriteResultDto } from "@/ipc/OperatingHoursWriteResultDto";

const opsLoadFromServer = vi.fn();
const opsPushToServer = vi.fn();
const deviceGetOperatingHours = vi.fn();
const opsSendToDevice = vi.fn();
const opsSendToDeviceRange = vi.fn();
const opsCompareDevice = vi.fn();
const opsCompareDeviceRange = vi.fn();

vi.mock("@/ipc/operatingHours", () => ({
  opsLoadFromServer: (...args: unknown[]) => opsLoadFromServer(...args),
  opsPushToServer: (...args: unknown[]) => opsPushToServer(...args),
  deviceGetOperatingHours: (...args: unknown[]) => deviceGetOperatingHours(...args),
  opsSendToDevice: (...args: unknown[]) => opsSendToDevice(...args),
  opsSendToDeviceRange: (...args: unknown[]) => opsSendToDeviceRange(...args),
  opsCompareDevice: (...args: unknown[]) => opsCompareDevice(...args),
  opsCompareDeviceRange: (...args: unknown[]) => opsCompareDeviceRange(...args),
}));

const getAppSettings = vi.fn();
vi.mock("@/ipc/settings", () => ({
  getAppSettings: (...args: unknown[]) => getAppSettings(...args),
}));

const backendGetSettings = vi.fn();
vi.mock("@/ipc/backend", () => ({
  backendGetSettings: (...args: unknown[]) => backendGetSettings(...args),
}));

function schedule(overrides: Partial<OperatingHoursScheduleDto> = {}): OperatingHoursScheduleDto {
  return {
    storeId: "store-1",
    storeName: "Store One",
    timezone: "Asia/Seoul",
    modifiedAt: "2024-01-01T00:00:00Z",
    checksum: 123,
    days: [
      { dayOfWeek: "MON", openMinutes: 540, closeMinutes: 1320 },
      { dayOfWeek: "TUE", openMinutes: 540, closeMinutes: 1320 },
      { dayOfWeek: "WED", openMinutes: 540, closeMinutes: 1320 },
      { dayOfWeek: "THU", openMinutes: 540, closeMinutes: 1320 },
      { dayOfWeek: "FRI", openMinutes: 540, closeMinutes: 1320 },
      { dayOfWeek: "SAT", openMinutes: 0, closeMinutes: 0 },
      { dayOfWeek: "SUN", openMinutes: 0, closeMinutes: 0 },
    ],
    ...overrides,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

describe("useOperatingHoursStore", () => {
  beforeEach(() => {
    opsLoadFromServer.mockReset();
    opsPushToServer.mockReset();
    deviceGetOperatingHours.mockReset();
    opsSendToDevice.mockReset();
    opsSendToDeviceRange.mockReset();
    opsCompareDevice.mockReset();
    opsCompareDeviceRange.mockReset();
    getAppSettings.mockReset();
    backendGetSettings.mockReset();
    useOperatingHoursStore.getState().reset();
  });

  afterEach(() => {
    useOperatingHoursStore.getState().reset();
  });

  it("hydrate seeds the device range and store id from settings", async () => {
    getAppSettings.mockResolvedValue({ scanStartId: 5, scanEndId: 20 });
    backendGetSettings.mockResolvedValue({ storeId: "store-42" });

    await useOperatingHoursStore.getState().hydrate();

    const state = useOperatingHoursStore.getState();
    expect(state.deviceRangeFrom).toBe(5);
    expect(state.deviceRangeTo).toBe(20);
    expect(state.currentDeviceId).toBe(5);
    expect(state.storeId).toBe("store-42");
  });

  it("hydrate tolerates a missing Tauri runtime", async () => {
    getAppSettings.mockRejectedValue(new Error("no tauri backend"));
    backendGetSettings.mockRejectedValue(new Error("no tauri backend"));

    await expect(useOperatingHoursStore.getState().hydrate()).resolves.toBeUndefined();
  });

  it("loadFromServer applies the schedule and marks it as live when not from cache", async () => {
    const result: OperatingHoursLoadResultDto = {
      success: true,
      fromCache: false,
      message: "Loaded operating hours from server.",
      code: null,
      schedule: schedule(),
    };
    opsLoadFromServer.mockResolvedValue(result);

    await useOperatingHoursStore.getState().loadFromServer();

    const state = useOperatingHoursStore.getState();
    expect(state.loadStatus).toBe("loaded");
    expect(state.isFromCache).toBe(false);
    expect(state.storeId).toBe("store-1");
    const monday = state.serverDays.find((day) => day.dayKey === "MON");
    expect(monday).toEqual({ dayKey: "MON", openMinutes: 540, closeMinutes: 1320, isClosed: false });
    const saturday = state.serverDays.find((day) => day.dayKey === "SAT");
    // Closed day keeps the 09:00-22:00 display default so toggling "closed" off is sensible.
    expect(saturday).toEqual({ dayKey: "SAT", openMinutes: 540, closeMinutes: 1320, isClosed: true });
  });

  it("loadFromServer surfaces the cache-fallback flag", async () => {
    opsLoadFromServer.mockResolvedValue({
      success: true,
      fromCache: true,
      message: "Loaded operating hours from local cache.",
      schedule: schedule(),
    });

    await useOperatingHoursStore.getState().loadFromServer();

    expect(useOperatingHoursStore.getState().isFromCache).toBe(true);
    expect(useOperatingHoursStore.getState().loadStatus).toBe("loaded");
  });

  it("loadFromServer reports failure without touching serverDays", async () => {
    opsLoadFromServer.mockResolvedValue({
      success: false,
      fromCache: false,
      message: "Backend store id is not selected.",
      code: "store_not_selected",
      schedule: null,
    });
    const before = useOperatingHoursStore.getState().serverDays;

    await useOperatingHoursStore.getState().loadFromServer();

    const state = useOperatingHoursStore.getState();
    expect(state.loadStatus).toBe("error");
    expect(state.serverStatusMessage).toBe("Backend store id is not selected.");
    expect(state.serverStatusCode).toBe("store_not_selected");
    expect(state.serverDays).toBe(before);
  });

  it("pushToServer sends closed days as 0/0 and applies the re-fetched schedule", async () => {
    useOperatingHoursStore.getState().setServerDay("SAT", { isClosed: true });
    opsPushToServer.mockResolvedValue({
      success: true,
      fromCache: false,
      message: "Loaded operating hours from server.",
      schedule: schedule({ checksum: 456 }),
    });

    await useOperatingHoursStore.getState().pushToServer();

    const sentDays = opsPushToServer.mock.calls[0][0];
    const saturday = sentDays.find((day: { dayOfWeek: string }) => day.dayOfWeek === "SAT");
    expect(saturday).toEqual({ dayOfWeek: "SAT", openMinutes: 0, closeMinutes: 0 });
    expect(useOperatingHoursStore.getState().schedule?.checksum).toBe(456);
    expect(useOperatingHoursStore.getState().pushing).toBe(false);
  });

  it("setServerDay edits a single day without touching the others", () => {
    useOperatingHoursStore.getState().setServerDay("TUE", { isClosed: true });

    const state = useOperatingHoursStore.getState();
    expect(state.serverDays.find((day) => day.dayKey === "TUE")?.isClosed).toBe(true);
    expect(state.serverDays.find((day) => day.dayKey === "MON")?.isClosed).toBe(false);
  });

  it("loadCurrentDevice flags a day as diff only when minutes or closed-status differ", async () => {
    // Server: Monday 09:00-22:00 (default), Tuesday 09:00-22:00 (default).
    const read: OperatingHoursDeviceReadDto = {
      success: true,
      message: "OK",
      schedule: {
        timezoneOffsetMinutes: 540,
        checksum: 1,
        days: [
          { dayOfWeek: "MON", openMinutes: 540, closeMinutes: 1320 }, // matches
          { dayOfWeek: "TUE", openMinutes: 600, closeMinutes: 1320 }, // open time differs
        ],
      },
    };
    deviceGetOperatingHours.mockResolvedValue(read);

    await useOperatingHoursStore.getState().loadCurrentDevice();

    const state = useOperatingHoursStore.getState();
    const monday = state.deviceDays.find((day) => day.dayKey === "MON");
    const tuesday = state.deviceDays.find((day) => day.dayKey === "TUE");
    expect(monday?.isDiff).toBe(false);
    expect(tuesday?.isDiff).toBe(true);
    expect(state.deviceStatusBadge).toBe("diff");
  });

  it("loadCurrentDevice reports no response as the err badge and clears day data", async () => {
    deviceGetOperatingHours.mockResolvedValue({ success: false, schedule: null, message: "GET_OPERATE_TIME failed." });

    await useOperatingHoursStore.getState().loadCurrentDevice();

    const state = useOperatingHoursStore.getState();
    expect(state.deviceStatusBadge).toBe("err");
    expect(state.deviceDays.every((day) => !day.hasData)).toBe(true);
  });

  it("navigatePrevDevice/navigateNextDevice stay within the configured range", () => {
    useOperatingHoursStore.getState().setDeviceRange(5, 7);
    deviceGetOperatingHours.mockResolvedValue({ success: false, schedule: null, message: "x" });

    useOperatingHoursStore.getState().navigatePrevDevice();
    expect(useOperatingHoursStore.getState().currentDeviceId).toBe(5);

    useOperatingHoursStore.getState().setCurrentDeviceId(7);
    useOperatingHoursStore.getState().navigateNextDevice();
    expect(useOperatingHoursStore.getState().currentDeviceId).toBe(7);
  });

  it("sendToAllDevices reports the success count and reloads the current device", async () => {
    useOperatingHoursStore.getState().setDeviceRange(1, 3);
    const results: OperatingHoursWriteResultDto[] = [
      { deviceId: 1, success: true, checksum: 1, message: "OK" },
      { deviceId: 2, success: false, checksum: 0, message: "Checksum mismatch." },
      { deviceId: 3, success: true, checksum: 1, message: "OK" },
    ];
    opsSendToDeviceRange.mockResolvedValue(results);
    deviceGetOperatingHours.mockResolvedValue({ success: false, schedule: null, message: "x" });

    await useOperatingHoursStore.getState().sendToAllDevices();

    expect(useOperatingHoursStore.getState().batchResultMessage).toBe("2/3");
    expect(useOperatingHoursStore.getState().isBatchInProgress).toBe(false);
    expect(deviceGetOperatingHours).toHaveBeenCalled();
  });

  it("sendToAllDevices sets batchTotal/batchDone before and after the write", async () => {
    useOperatingHoursStore.getState().setDeviceRange(5, 8); // inclusive range of 4 devices
    const pending = deferred<OperatingHoursWriteResultDto[]>();
    opsSendToDeviceRange.mockReturnValueOnce(pending.promise);
    deviceGetOperatingHours.mockResolvedValue({ success: false, schedule: null, message: "x" });

    const sendAll = useOperatingHoursStore.getState().sendToAllDevices();

    // Before the write resolves: total is the inclusive range size, done is zeroed.
    expect(useOperatingHoursStore.getState().batchTotal).toBe(4);
    expect(useOperatingHoursStore.getState().batchDone).toBe(0);

    const results: OperatingHoursWriteResultDto[] = [
      { deviceId: 5, success: true, checksum: 1, message: "OK" },
      { deviceId: 6, success: true, checksum: 1, message: "OK" },
      { deviceId: 7, success: true, checksum: 1, message: "OK" },
      { deviceId: 8, success: true, checksum: 1, message: "OK" },
    ];
    pending.resolve(results);
    await sendAll;

    expect(useOperatingHoursStore.getState().batchDone).toBe(4);
    expect(useOperatingHoursStore.getState().batchTotal).toBe(4);
  });

  it("applyBatchProgress sets batchDone/batchTotal from the event payload", () => {
    useOperatingHoursStore.getState().applyBatchProgress({ done: 3, total: 10, progress: 30 });

    const state = useOperatingHoursStore.getState();
    expect(state.batchDone).toBe(3);
    expect(state.batchTotal).toBe(10);
  });

  it("selectBatchProgressValue mirrors BatchProgressValue's guarded percentage", () => {
    expect(selectBatchProgressValue({ batchDone: 3, batchTotal: 10 })).toBe(30);
    expect(selectBatchProgressValue({ batchDone: 0, batchTotal: 0 })).toBe(0);
    expect(selectBatchProgressValue({ batchDone: 10, batchTotal: 10 })).toBe(100);
  });

  it("compareCurrentDevice opens the dialog with a single result", async () => {
    const result: OperatingHoursCompareResultDto = {
      deviceId: 1,
      status: "diff",
      days: [],
      message: "OK",
    };
    opsCompareDevice.mockResolvedValue(result);

    await useOperatingHoursStore.getState().compareCurrentDevice();

    const state = useOperatingHoursStore.getState();
    expect(state.compareOpen).toBe(true);
    expect(state.compareIsBatch).toBe(false);
    expect(state.compareResults).toEqual([result]);
  });

  it("compareAllDevices opens the dialog in batch mode", async () => {
    useOperatingHoursStore.getState().setDeviceRange(1, 2);
    const results: OperatingHoursCompareResultDto[] = [
      { deviceId: 1, status: "match", days: [], message: "OK" },
      { deviceId: 2, status: "error", days: [], message: "GET_OPERATE_TIME failed." },
    ];
    opsCompareDeviceRange.mockResolvedValue(results);

    await useOperatingHoursStore.getState().compareAllDevices();

    const state = useOperatingHoursStore.getState();
    expect(state.compareOpen).toBe(true);
    expect(state.compareIsBatch).toBe(true);
    expect(state.compareResults).toHaveLength(2);
  });

  it("closeCompare hides the dialog without clearing the results", () => {
    useOperatingHoursStore.setState({ compareOpen: true, compareResults: [{ deviceId: 1, status: "match", days: [], message: "OK" }] });

    useOperatingHoursStore.getState().closeCompare();

    expect(useOperatingHoursStore.getState().compareOpen).toBe(false);
    expect(useOperatingHoursStore.getState().compareResults).toHaveLength(1);
  });

  it("reset drops every field back to its default", () => {
    useOperatingHoursStore.setState({ storeId: "x", loadStatus: "loaded", compareOpen: true });

    useOperatingHoursStore.getState().reset();

    const state = useOperatingHoursStore.getState();
    expect(state.storeId).toBe("");
    expect(state.loadStatus).toBe("idle");
    expect(state.compareOpen).toBe(false);
    expect(state.serverDays).toHaveLength(7);
    expect(state.deviceDays.every((day) => !day.hasData)).toBe(true);
  });
});
