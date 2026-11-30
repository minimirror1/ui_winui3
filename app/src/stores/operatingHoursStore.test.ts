import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  isEqualTimeDay,
  OPS_EDIT_HISTORY_LIMIT,
  selectBatchProgressValue,
  selectCanSendToDevices,
  selectDirtyDayKeys,
  selectHasEqualTimeDays,
  selectHasInvalidDays,
  selectHasUnsavedEdits,
  selectSendBlockedReason,
  selectServerEditLocked,
  useOperatingHoursStore,
} from "./operatingHoursStore";
import type { OperatingHoursCompareResultDto } from "@/ipc/OperatingHoursCompareResultDto";
import type { OperatingHoursDeviceReadDto } from "@/ipc/OperatingHoursDeviceReadDto";
import type { OperatingHoursLoadResultDto } from "@/ipc/OperatingHoursLoadResultDto";
import type { OperatingHoursScheduleDto } from "@/ipc/OperatingHoursScheduleDto";
import type { OperatingHoursWriteResultDto } from "@/ipc/OperatingHoursWriteResultDto";
import { readApplyRecord, scheduleFingerprint } from "@/lib/operatingHoursStatus";
import { deferred } from "@/test/fixtures";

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

/** A server load that succeeded — the only state the send actions work from. */
const LOADED_FROM_SERVER: OperatingHoursLoadResultDto = {
  success: true,
  fromCache: false,
  message: "Loaded operating hours from server.",
  code: null,
  schedule: schedule(),
};

/** A load that failed with nothing to fall back to (no store, no server, no usable cache). */
const LOAD_FAILED: OperatingHoursLoadResultDto = {
  success: false,
  fromCache: false,
  message: "Backend is unreachable.",
  code: null,
  schedule: null,
};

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

  it("hydrate drops settings that land after the page was left (reset)", async () => {
    const settings = deferred<{ scanStartId: number; scanEndId: number }>();
    getAppSettings.mockReturnValue(settings.promise);
    backendGetSettings.mockResolvedValue({ storeId: "store-42" });

    const hydrating = useOperatingHoursStore.getState().hydrate();
    useOperatingHoursStore.getState().reset();
    settings.resolve({ scanStartId: 5, scanEndId: 20 });
    await hydrating;

    const state = useOperatingHoursStore.getState();
    expect(state.deviceRangeFrom).toBe(1);
    expect(state.storeId).toBe("");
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

  it("setServerDays applies one edit to the listed days and leaves every other day as it was", () => {
    useOperatingHoursStore.getState().setServerDay("TUE", { isClosed: true });

    useOperatingHoursStore.getState().setServerDays(["MON", "WED", "FRI"], {
      isClosed: false,
      openMinutes: 600,
      closeMinutes: 1200,
    });

    const days = useOperatingHoursStore.getState().serverDays;
    const day = (key: string) => days.find((candidate) => candidate.dayKey === key);
    for (const key of ["MON", "WED", "FRI"]) {
      expect(day(key)).toEqual({ dayKey: key, openMinutes: 600, closeMinutes: 1200, isClosed: false });
    }
    // The day closed above is not listed, so it stays closed — and so do the untouched defaults.
    expect(day("TUE")).toEqual({ dayKey: "TUE", openMinutes: 540, closeMinutes: 1320, isClosed: true });
    for (const key of ["THU", "SAT", "SUN"]) {
      expect(day(key)).toEqual({ dayKey: key, openMinutes: 540, closeMinutes: 1320, isClosed: false });
    }
  });

  it("setServerDays can close several days without touching the times they hold", () => {
    useOperatingHoursStore.getState().setServerDay("SAT", { openMinutes: 600, closeMinutes: 1080 });

    useOperatingHoursStore.getState().setServerDays(["SAT", "SUN"], { isClosed: true });

    const days = useOperatingHoursStore.getState().serverDays;
    expect(days.find((day) => day.dayKey === "SAT")).toEqual({
      dayKey: "SAT",
      openMinutes: 600,
      closeMinutes: 1080,
      isClosed: true,
    });
    expect(days.find((day) => day.dayKey === "SUN")).toEqual({
      dayKey: "SUN",
      openMinutes: 540,
      closeMinutes: 1320,
      isClosed: true,
    });
  });

  it("setServerDays with no days changes no row", () => {
    const before = useOperatingHoursStore.getState().serverDays;

    useOperatingHoursStore.getState().setServerDays([], { openMinutes: 600, closeMinutes: 1200 });

    expect(useOperatingHoursStore.getState().serverDays).toEqual(before);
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
    deviceGetOperatingHours.mockResolvedValue({
      success: false,
      schedule: null,
      message: "No response from device.",
    });

    await useOperatingHoursStore.getState().loadCurrentDevice();

    const state = useOperatingHoursStore.getState();
    expect(state.deviceStatusBadge).toBe("err");
    expect(state.deviceReadError).toBe("noResponse");
    expect(state.deviceDays.every((day) => !day.hasData)).toBe(true);
  });

  describe("re-reading the current device", () => {
    /** A device open 09:00–22:00 all week — the same as the store's initial server rows, so it reads as a match. */
    const STORED: OperatingHoursDeviceReadDto = {
      success: true,
      message: "OK",
      schedule: {
        timezoneOffsetMinutes: 540,
        checksum: 1,
        days: ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"].map((dayOfWeek) => ({
          dayOfWeek,
          openMinutes: 540,
          closeMinutes: 1320,
        })),
      },
    };
    const NO_RESPONSE: OperatingHoursDeviceReadDto = {
      success: false,
      schedule: null,
      message: "No response from device.",
    };
    const NOW = new Date(2026, 10, 9, 14, 3, 7);

    const state = () => useOperatingHoursStore.getState();
    const hasNoRows = () => state().deviceDays.every((day) => !day.hasData);

    beforeEach(() => {
      // Only the clock: promises and `waitFor` keep their real timers.
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(NOW);
      state().setDeviceRange(1, 5);
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("starts with nothing read: no kind, no time", () => {
      expect(state().deviceReadError).toBeNull();
      expect(state().deviceReadAt).toBeNull();
    });

    it("reads the selected device once, by its ID, and writes nothing", async () => {
      useOperatingHoursStore.setState({ currentDeviceId: 3 });
      deviceGetOperatingHours.mockResolvedValue(STORED);

      await state().loadCurrentDevice();

      expect(deviceGetOperatingHours).toHaveBeenCalledTimes(1);
      expect(deviceGetOperatingHours).toHaveBeenCalledWith(3);
      expect(opsSendToDevice).not.toHaveBeenCalled();
      expect(opsSendToDeviceRange).not.toHaveBeenCalled();
      expect(opsPushToServer).not.toHaveBeenCalled();
      expect(state().deviceDays.every((day) => day.hasData)).toBe(true);
    });

    it("stamps the finish time of a read that found a schedule, and has no error", async () => {
      deviceGetOperatingHours.mockResolvedValue(STORED);

      await state().loadCurrentDevice();

      expect(state().deviceReadError).toBeNull();
      expect(state().deviceReadAt).toBe(NOW.getTime());
      expect(state().deviceStatusBadge).toBe("ok");
      expect(state().deviceReading).toBe(false);
    });

    it("tells no response apart: the backend's no-response sentence, with the badge and a time", async () => {
      deviceGetOperatingHours.mockResolvedValue(NO_RESPONSE);

      await state().loadCurrentDevice();

      expect(state().deviceReadError).toBe("noResponse");
      expect(state().deviceStatusBadge).toBe("err");
      expect(state().deviceReadAt).toBe(NOW.getTime());
      expect(hasNoRows()).toBe(true);
    });

    it("tells a call that is rejected apart as no response, and keeps its reason", async () => {
      deviceGetOperatingHours.mockRejectedValue(new Error("Not connected to a serial port"));

      await state().loadCurrentDevice();

      expect(state().deviceReadError).toBe("noResponse");
      expect(state().deviceStatusBadge).toBe("err");
      expect(state().deviceStatusMessage).toBe("Not connected to a serial port");
      expect(state().deviceReadAt).toBe(NOW.getTime());
      expect(state().deviceReading).toBe(false);
    });

    it("tells an error from the device apart, and keeps the device's words", async () => {
      deviceGetOperatingHours.mockResolvedValue({
        success: false,
        schedule: null,
        message: "Device did not recognize the command.",
      });

      await state().loadCurrentDevice();

      expect(state().deviceReadError).toBe("deviceError");
      expect(state().deviceStatusBadge).toBe("err");
      expect(state().deviceStatusMessage).toBe("Device did not recognize the command.");
      expect(hasNoRows()).toBe(true);
    });

    it("tells a device that answers with no day data apart: nothing stored, not no response", async () => {
      deviceGetOperatingHours.mockResolvedValue({
        success: true,
        message: "OK",
        schedule: { timezoneOffsetMinutes: 540, checksum: 0, days: [] },
      } satisfies OperatingHoursDeviceReadDto);

      await state().loadCurrentDevice();

      expect(state().deviceReadError).toBe("notStored");
      expect(state().deviceStatusBadge).toBe("err");
      expect(state().deviceReadAt).toBe(NOW.getTime());
      expect(hasNoRows()).toBe(true);
    });

    it("moves the time on with every read and drops an earlier error once a read finds a schedule", async () => {
      deviceGetOperatingHours.mockResolvedValueOnce(NO_RESPONSE).mockResolvedValueOnce(STORED);

      await state().loadCurrentDevice();
      expect(state().deviceReadError).toBe("noResponse");

      vi.setSystemTime(new Date(2026, 10, 9, 14, 5, 9));
      await state().loadCurrentDevice();

      expect(state().deviceReadError).toBeNull();
      expect(state().deviceReadAt).toBe(new Date(2026, 10, 9, 14, 5, 9).getTime());
      expect(state().deviceStatusBadge).toBe("ok");
    });

    it("keeps the previous rows and time while a re-read of the same device is under way", async () => {
      deviceGetOperatingHours.mockResolvedValueOnce(STORED);
      await state().loadCurrentDevice();
      const pending = deferred<OperatingHoursDeviceReadDto>();
      deviceGetOperatingHours.mockReturnValueOnce(pending.promise);

      const reading = state().loadCurrentDevice();

      expect(state().deviceReading).toBe(true);
      expect(state().deviceReadAt).toBe(NOW.getTime());
      expect(hasNoRows()).toBe(false);

      pending.resolve(NO_RESPONSE);
      await reading;
      expect(state().deviceReading).toBe(false);
      expect(state().deviceReadError).toBe("noResponse");
    });

    describe("an answer that arrives after the pane has moved on", () => {
      it("is dropped when another device was selected: the new device's own read decides", async () => {
        const first = deferred<OperatingHoursDeviceReadDto>();
        const second = deferred<OperatingHoursDeviceReadDto>();
        deviceGetOperatingHours
          .mockReturnValueOnce(first.promise)
          .mockReturnValueOnce(second.promise);
        const readingFirst = state().loadCurrentDevice();

        state().setCurrentDeviceId(2);
        expect(deviceGetOperatingHours).toHaveBeenNthCalledWith(1, 1);
        expect(deviceGetOperatingHours).toHaveBeenNthCalledWith(2, 2);

        first.resolve(STORED);
        await readingFirst;

        // Device 1's schedule is nowhere, and the pane is still waiting for device 2.
        expect(state().currentDeviceId).toBe(2);
        expect(hasNoRows()).toBe(true);
        expect(state().deviceStatusBadge).toBe("idle");
        expect(state().deviceReadAt).toBeNull();
        expect(state().deviceReading).toBe(true);

        second.resolve(NO_RESPONSE);
        await vi.waitFor(() => expect(state().deviceReading).toBe(false));
        expect(state().deviceReadError).toBe("noResponse");
        expect(hasNoRows()).toBe(true);
      });

      it("is dropped, failure or not, and does not leave the pane reading", async () => {
        const first = deferred<OperatingHoursDeviceReadDto>();
        const second = deferred<OperatingHoursDeviceReadDto>();
        deviceGetOperatingHours
          .mockReturnValueOnce(first.promise)
          .mockReturnValueOnce(second.promise);
        const readingFirst = state().loadCurrentDevice();
        state().setCurrentDeviceId(2);

        first.reject(new Error("Not connected to a serial port"));
        await readingFirst;

        expect(state().deviceReadError).toBeNull();
        expect(state().deviceStatusMessage).toBe("");
        expect(state().deviceReading).toBe(true);

        second.resolve(STORED);
        await vi.waitFor(() => expect(state().deviceReading).toBe(false));
        expect(state().deviceStatusBadge).toBe("ok");
      });

      it("is dropped when the range moved the current device — and the pane stops reading", async () => {
        const pending = deferred<OperatingHoursDeviceReadDto>();
        deviceGetOperatingHours.mockReturnValueOnce(pending.promise);
        const reading = state().loadCurrentDevice();
        expect(state().deviceReading).toBe(true);

        // Device 1 is outside the new range, so the selection is clamped onto device 4 and no
        // read is started for it.
        state().setDeviceRange(4, 5);
        expect(state().currentDeviceId).toBe(4);
        expect(state().deviceReading).toBe(false);

        pending.resolve(STORED);
        await reading;

        expect(hasNoRows()).toBe(true);
        expect(state().deviceReadAt).toBeNull();
        expect(state().deviceReadError).toBeNull();
        expect(state().deviceStatusBadge).toBe("idle");
        expect(state().deviceReading).toBe(false);
      });

      it("is dropped when the selection moved with no one telling the store, and the pane stops reading", async () => {
        const pending = deferred<OperatingHoursDeviceReadDto>();
        deviceGetOperatingHours.mockReturnValueOnce(pending.promise);
        const reading = state().loadCurrentDevice();

        useOperatingHoursStore.setState({ currentDeviceId: 4 });
        pending.resolve(STORED);
        await reading;

        expect(hasNoRows()).toBe(true);
        expect(state().deviceReadAt).toBeNull();
        expect(state().deviceReading).toBe(false);
      });

      it("is dropped when a newer read of the same device took over — in either order", async () => {
        const older = deferred<OperatingHoursDeviceReadDto>();
        const newer = deferred<OperatingHoursDeviceReadDto>();
        deviceGetOperatingHours
          .mockReturnValueOnce(older.promise)
          .mockReturnValueOnce(newer.promise);
        const readingOlder = state().loadCurrentDevice();
        const readingNewer = state().loadCurrentDevice();

        // The older read answers first: it must not end the newer one's wait.
        older.resolve(NO_RESPONSE);
        await readingOlder;
        expect(state().deviceReading).toBe(true);
        expect(state().deviceReadError).toBeNull();

        newer.resolve(STORED);
        await readingNewer;
        expect(state().deviceReading).toBe(false);
        expect(state().deviceStatusBadge).toBe("ok");

        // And the other way round: the newer read's answer is not overwritten by a late older one.
        const late = deferred<OperatingHoursDeviceReadDto>();
        const quick = deferred<OperatingHoursDeviceReadDto>();
        deviceGetOperatingHours
          .mockReturnValueOnce(late.promise)
          .mockReturnValueOnce(quick.promise);
        const readingLate = state().loadCurrentDevice();
        const readingQuick = state().loadCurrentDevice();
        quick.resolve(NO_RESPONSE);
        await readingQuick;
        late.resolve(STORED);
        await readingLate;

        expect(state().deviceReadError).toBe("noResponse");
        expect(hasNoRows()).toBe(true);
      });

      it("is dropped when the page was reset — the next visit starts from nothing read", async () => {
        const pending = deferred<OperatingHoursDeviceReadDto>();
        deviceGetOperatingHours.mockReturnValueOnce(pending.promise);
        const reading = state().loadCurrentDevice();

        state().reset();
        pending.resolve(STORED);
        await reading;

        expect(hasNoRows()).toBe(true);
        expect(state().deviceReadAt).toBeNull();
        expect(state().deviceStatusBadge).toBe("idle");
        expect(state().deviceReading).toBe(false);
      });
    });

    describe("selecting another device", () => {
      /** What a finished read of the first device leaves on screen. */
      async function readDeviceOne() {
        deviceGetOperatingHours.mockResolvedValueOnce(STORED);
        await state().loadCurrentDevice();
        expect(state().deviceReadAt).toBe(NOW.getTime());
        expect(hasNoRows()).toBe(false);
      }

      it("forgets the previous device's rows, badge, error and time before the new read completes", async () => {
        await readDeviceOne();
        deviceGetOperatingHours.mockReturnValueOnce(new Promise(() => {}));

        state().setCurrentDeviceId(2);

        expect(hasNoRows()).toBe(true);
        expect(state().deviceStatusBadge).toBe("idle");
        expect(state().deviceStatusMessage).toBe("");
        expect(state().deviceReadError).toBeNull();
        expect(state().deviceReadAt).toBeNull();
        expect(state().deviceReading).toBe(true);
      });

      it("forgets them when the range clamps the selection onto another device", async () => {
        await readDeviceOne();

        state().setDeviceRange(3, 5);

        expect(state().currentDeviceId).toBe(3);
        expect(hasNoRows()).toBe(true);
        expect(state().deviceStatusBadge).toBe("idle");
        expect(state().deviceReadAt).toBeNull();
      });

      it("keeps them when the range changes but the selected device stays put", async () => {
        await readDeviceOne();

        state().setDeviceRange(1, 8);

        expect(state().currentDeviceId).toBe(1);
        expect(hasNoRows()).toBe(false);
        expect(state().deviceReadAt).toBe(NOW.getTime());
      });

      it("forgets a failure too: no error line or time carries over to the next device", async () => {
        deviceGetOperatingHours.mockResolvedValueOnce(NO_RESPONSE);
        await state().loadCurrentDevice();
        expect(state().deviceReadError).toBe("noResponse");
        deviceGetOperatingHours.mockReturnValueOnce(new Promise(() => {}));

        state().navigateNextDevice();

        expect(state().currentDeviceId).toBe(2);
        expect(state().deviceReadError).toBeNull();
        expect(state().deviceReadAt).toBeNull();
        expect(state().deviceStatusBadge).toBe("idle");
      });
    });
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
    opsLoadFromServer.mockResolvedValue(LOADED_FROM_SERVER);
    await useOperatingHoursStore.getState().loadFromServer();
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

  it("sendToAllDevices keeps a rejected batch's error out of the success tally", async () => {
    opsLoadFromServer.mockResolvedValue(LOADED_FROM_SERVER);
    await useOperatingHoursStore.getState().loadFromServer();
    useOperatingHoursStore.getState().setDeviceRange(1, 3);
    opsSendToDeviceRange.mockRejectedValue(new Error("Not connected to a serial port"));
    deviceGetOperatingHours.mockResolvedValue({ success: false, schedule: null, message: "x" });

    await useOperatingHoursStore.getState().sendToAllDevices();

    const state = useOperatingHoursStore.getState();
    expect(state.batchError).toBe("Not connected to a serial port");
    expect(state.batchResultMessage).toBe("");
    expect(state.batchLabel).toBe("send");
    expect(state.isBatchInProgress).toBe(false);
  });

  it("sendToAllDevices clears the previous batch's error and tally when it starts", async () => {
    opsLoadFromServer.mockResolvedValue(LOADED_FROM_SERVER);
    await useOperatingHoursStore.getState().loadFromServer();
    useOperatingHoursStore.setState({ batchError: "Not connected to a serial port", batchResultMessage: "1/3" });
    const pending = deferred<OperatingHoursWriteResultDto[]>();
    opsSendToDeviceRange.mockReturnValueOnce(pending.promise);
    deviceGetOperatingHours.mockResolvedValue({ success: false, schedule: null, message: "x" });

    const sendAll = useOperatingHoursStore.getState().sendToAllDevices();

    expect(useOperatingHoursStore.getState().batchError).toBe("");
    expect(useOperatingHoursStore.getState().batchResultMessage).toBe("");

    pending.resolve([{ deviceId: 1, success: true, checksum: 1, message: "OK" }]);
    await sendAll;
    expect(useOperatingHoursStore.getState().batchError).toBe("");
    expect(useOperatingHoursStore.getState().batchResultMessage).toBe("1/1");
  });

  it("sendToAllDevices sets batchTotal/batchDone before and after the write", async () => {
    opsLoadFromServer.mockResolvedValue(LOADED_FROM_SERVER);
    await useOperatingHoursStore.getState().loadFromServer();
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
      deviceTimezoneOffsetMinutes: 480,
      expectedTimezoneOffsetMinutes: 540,
      timezoneOffsetMismatch: true,
    };
    opsCompareDevice.mockResolvedValue(result);

    await useOperatingHoursStore.getState().compareCurrentDevice();

    const state = useOperatingHoursStore.getState();
    expect(state.compareOpen).toBe(true);
    expect(state.compareIsBatch).toBe(false);
    expect(state.compareResults).toEqual([result]);
  });

  it("compareCurrentDevice labels a failed compare with the device it asked, even after a device switch", async () => {
    useOperatingHoursStore.setState({ currentDeviceId: 5 });
    const pending = deferred<OperatingHoursCompareResultDto>();
    opsCompareDevice.mockReturnValueOnce(pending.promise);
    const comparing = useOperatingHoursStore.getState().compareCurrentDevice();

    // ‹ › / the selector moved on while the compare ran (not a page leave, so the result still opens).
    useOperatingHoursStore.setState({ currentDeviceId: 6 });
    pending.reject(new Error("GET_OPERATE_TIME timed out"));
    await comparing;

    expect(opsCompareDevice).toHaveBeenCalledWith(5, expect.any(Array));
    const state = useOperatingHoursStore.getState();
    expect(state.compareOpen).toBe(true);
    expect(state.compareResults).toHaveLength(1);
    expect(state.compareResults[0]).toMatchObject({ deviceId: 5, status: "error", message: "GET_OPERATE_TIME timed out" });
  });

  it("compareAllDevices opens the dialog in batch mode", async () => {
    useOperatingHoursStore.getState().setDeviceRange(1, 2);
    const results: OperatingHoursCompareResultDto[] = [
      { deviceId: 1, status: "match", days: [], message: "OK", deviceTimezoneOffsetMinutes: null, expectedTimezoneOffsetMinutes: null, timezoneOffsetMismatch: false },
      { deviceId: 2, status: "error", days: [], message: "GET_OPERATE_TIME failed.", deviceTimezoneOffsetMinutes: null, expectedTimezoneOffsetMinutes: null, timezoneOffsetMismatch: false },
    ];
    opsCompareDeviceRange.mockResolvedValue(results);

    await useOperatingHoursStore.getState().compareAllDevices();

    const state = useOperatingHoursStore.getState();
    expect(state.compareOpen).toBe(true);
    expect(state.compareIsBatch).toBe(true);
    expect(state.compareResults).toHaveLength(2);
  });

  it("compareAllDevices keeps a rejected batch's error out of the success tally, and clears it on the next run", async () => {
    useOperatingHoursStore.getState().setDeviceRange(1, 2);
    useOperatingHoursStore.setState({ batchResultMessage: "2/3" });
    opsCompareDeviceRange.mockRejectedValueOnce(new Error("Not connected to a serial port"));

    await useOperatingHoursStore.getState().compareAllDevices();

    let state = useOperatingHoursStore.getState();
    expect(state.batchError).toBe("Not connected to a serial port");
    expect(state.batchLabel).toBe("compare");
    expect(state.isBatchInProgress).toBe(false);
    expect(state.compareOpen).toBe(false);
    expect(state.batchResultMessage).toBe("2/3");

    opsCompareDeviceRange.mockResolvedValueOnce([{ deviceId: 1, status: "match", days: [], message: "OK", deviceTimezoneOffsetMinutes: null, expectedTimezoneOffsetMinutes: null, timezoneOffsetMismatch: false }]);
    await useOperatingHoursStore.getState().compareAllDevices();

    state = useOperatingHoursStore.getState();
    expect(state.batchError).toBe("");
    expect(state.compareOpen).toBe(true);
  });

  it("closeCompare hides the dialog without clearing the results", () => {
    useOperatingHoursStore.setState({ compareOpen: true, compareResults: [{ deviceId: 1, status: "match", days: [], message: "OK", deviceTimezoneOffsetMinutes: null, expectedTimezoneOffsetMinutes: null, timezoneOffsetMismatch: false }] });

    useOperatingHoursStore.getState().closeCompare();

    expect(useOperatingHoursStore.getState().compareOpen).toBe(false);
    expect(useOperatingHoursStore.getState().compareResults).toHaveLength(1);
  });

  describe("sending needs a loaded schedule", () => {
    /** Mon–Fri 09:00–22:00, Sat 10:00–18:00 (the operator's edit), Sun closed — as sent. */
    const EDITED_WEEK = [
      ...["MON", "TUE", "WED", "THU", "FRI"].map((dayOfWeek) => ({
        dayOfWeek,
        openMinutes: 540,
        closeMinutes: 1320,
      })),
      { dayOfWeek: "SAT", openMinutes: 600, closeMinutes: 1080 },
      { dayOfWeek: "SUN", openMinutes: 0, closeMinutes: 0 },
    ];

    /** Both send actions, as the two buttons run them. */
    async function pressBothSendButtons() {
      await useOperatingHoursStore.getState().sendToCurrentDevice();
      await useOperatingHoursStore.getState().sendToAllDevices();
    }

    function expectNothingSent() {
      expect(opsSendToDevice).not.toHaveBeenCalled();
      expect(opsSendToDeviceRange).not.toHaveBeenCalled();
      // No read-back either: the send actions returned before doing anything.
      expect(deviceGetOperatingHours).not.toHaveBeenCalled();
      const state = useOperatingHoursStore.getState();
      expect(state.deviceSending).toBe(false);
      expect(state.isBatchInProgress).toBe(false);
    }

    beforeEach(() => {
      deviceGetOperatingHours.mockResolvedValue({ success: false, schedule: null, message: "x" });
    });

    it("selectCanSendToDevices needs a successful status and a schedule", () => {
      const serverDays = useOperatingHoursStore.getState().serverDays;
      expect(selectCanSendToDevices({ loadStatus: "loaded", schedule: schedule(), serverDays })).toBe(true);
      expect(selectCanSendToDevices({ loadStatus: "loaded", schedule: null, serverDays })).toBe(false);
      // A schedule from an earlier load does not help once the status says the last load failed.
      for (const loadStatus of ["idle", "loading", "error"] as const) {
        expect(selectCanSendToDevices({ loadStatus, schedule: schedule(), serverDays })).toBe(false);
      }
    });

    it("refuses before any load — the initial 09:00–22:00 rows never reach the IPC", async () => {
      const state = useOperatingHoursStore.getState();
      expect(state.loadStatus).toBe("idle");
      expect(state.serverDays.every((day) => day.openMinutes === 540 && day.closeMinutes === 1320)).toBe(true);
      expect(selectCanSendToDevices(state)).toBe(false);

      await pressBothSendButtons();

      expectNothingSent();
    });

    it("refuses after a failed load, and editing the default rows does not unlock it", async () => {
      opsLoadFromServer.mockResolvedValue(LOAD_FAILED);
      await useOperatingHoursStore.getState().loadFromServer();
      useOperatingHoursStore.getState().setServerDay("MON", { openMinutes: 600 });

      expect(useOperatingHoursStore.getState().loadStatus).toBe("error");
      expect(selectCanSendToDevices(useOperatingHoursStore.getState())).toBe(false);

      await pressBothSendButtons();

      expectNothingSent();
    });

    it("refuses after a failed load, and applying one time to several default rows does not unlock it", async () => {
      opsLoadFromServer.mockResolvedValue(LOAD_FAILED);
      await useOperatingHoursStore.getState().loadFromServer();
      useOperatingHoursStore.getState().setServerDays(["MON", "TUE", "WED"], { openMinutes: 600, closeMinutes: 1200 });

      expect(useOperatingHoursStore.getState().loadStatus).toBe("error");
      expect(selectCanSendToDevices(useOperatingHoursStore.getState())).toBe(false);

      await pressBothSendButtons();

      expectNothingSent();
    });

    it("applying one time to several days sends and saves nothing by itself; a later send carries those days", async () => {
      opsLoadFromServer.mockResolvedValue(LOADED_FROM_SERVER);
      await useOperatingHoursStore.getState().loadFromServer();
      opsSendToDevice.mockResolvedValue({ deviceId: 1, success: true, checksum: 1, message: "OK" });

      useOperatingHoursStore.getState().setServerDays(["SAT", "SUN"], {
        isClosed: false,
        openMinutes: 600,
        closeMinutes: 1080,
      });

      expect(opsSendToDevice).not.toHaveBeenCalled();
      expect(opsSendToDeviceRange).not.toHaveBeenCalled();
      expect(opsPushToServer).not.toHaveBeenCalled();
      expect(useOperatingHoursStore.getState().loadStatus).toBe("loaded");
      expect(selectCanSendToDevices(useOperatingHoursStore.getState())).toBe(true);

      await useOperatingHoursStore.getState().sendToCurrentDevice();

      expect(opsSendToDevice).toHaveBeenCalledTimes(1);
      expect(opsSendToDevice).toHaveBeenCalledWith(1, [
        ...["MON", "TUE", "WED", "THU", "FRI"].map((dayOfWeek) => ({ dayOfWeek, openMinutes: 540, closeMinutes: 1320 })),
        { dayOfWeek: "SAT", openMinutes: 600, closeMinutes: 1080 },
        { dayOfWeek: "SUN", openMinutes: 600, closeMinutes: 1080 },
      ]);
    });

    it("refuses when the load call itself throws", async () => {
      opsLoadFromServer.mockRejectedValue(new Error("no tauri backend"));
      await useOperatingHoursStore.getState().loadFromServer();

      expect(useOperatingHoursStore.getState().loadStatus).toBe("error");
      expect(selectCanSendToDevices(useOperatingHoursStore.getState())).toBe(false);

      await pressBothSendButtons();

      expectNothingSent();
    });

    it("refuses while a load is still in flight, and allows it once the load succeeds", async () => {
      const pending = deferred<OperatingHoursLoadResultDto>();
      opsLoadFromServer.mockReturnValueOnce(pending.promise);

      const load = useOperatingHoursStore.getState().loadFromServer();
      expect(useOperatingHoursStore.getState().loadStatus).toBe("loading");
      expect(selectCanSendToDevices(useOperatingHoursStore.getState())).toBe(false);
      await pressBothSendButtons();
      expectNothingSent();

      pending.resolve(LOADED_FROM_SERVER);
      await load;

      expect(selectCanSendToDevices(useOperatingHoursStore.getState())).toBe(true);
    });

    it("sends the loaded days plus the operator's edits after a successful server load", async () => {
      opsLoadFromServer.mockResolvedValue(LOADED_FROM_SERVER);
      await useOperatingHoursStore.getState().loadFromServer();
      useOperatingHoursStore.getState().setServerDay("SAT", { isClosed: false, openMinutes: 600, closeMinutes: 1080 });
      opsSendToDevice.mockResolvedValue({ deviceId: 1, success: true, checksum: 1, message: "OK" });

      expect(useOperatingHoursStore.getState().isFromCache).toBe(false);
      expect(selectCanSendToDevices(useOperatingHoursStore.getState())).toBe(true);

      await useOperatingHoursStore.getState().sendToCurrentDevice();

      expect(opsSendToDevice).toHaveBeenCalledTimes(1);
      expect(opsSendToDevice).toHaveBeenCalledWith(1, EDITED_WEEK);
      expect(useOperatingHoursStore.getState().deviceSendMessage).toBe("OK");
    });

    it("counts a schedule the backend reports as loaded from the cache", async () => {
      opsLoadFromServer.mockResolvedValue({
        success: true,
        fromCache: true,
        message: "Loaded operating hours from local cache.",
        code: null,
        schedule: schedule(),
      } satisfies OperatingHoursLoadResultDto);
      opsSendToDeviceRange.mockResolvedValue([
        { deviceId: 1, success: true, checksum: 1, message: "OK" },
        { deviceId: 2, success: true, checksum: 1, message: "OK" },
      ]);
      await useOperatingHoursStore.getState().loadFromServer();
      useOperatingHoursStore.getState().setDeviceRange(1, 2);

      expect(useOperatingHoursStore.getState().isFromCache).toBe(true);
      expect(selectCanSendToDevices(useOperatingHoursStore.getState())).toBe(true);

      await useOperatingHoursStore.getState().sendToAllDevices();

      expect(opsSendToDeviceRange).toHaveBeenCalledTimes(1);
      expect(opsSendToDeviceRange).toHaveBeenCalledWith(1, 2, [
        ...EDITED_WEEK.slice(0, 5),
        { dayOfWeek: "SAT", openMinutes: 0, closeMinutes: 0 },
        { dayOfWeek: "SUN", openMinutes: 0, closeMinutes: 0 },
      ]);
    });

    it("turns sending off after a failed reload but keeps the loaded rows on screen, until a load succeeds", async () => {
      opsLoadFromServer.mockResolvedValue(LOADED_FROM_SERVER);
      await useOperatingHoursStore.getState().loadFromServer();
      useOperatingHoursStore.getState().setServerDay("MON", { openMinutes: 600 });
      const editedDays = useOperatingHoursStore.getState().serverDays;
      expect(selectCanSendToDevices(useOperatingHoursStore.getState())).toBe(true);

      opsLoadFromServer.mockResolvedValue(LOAD_FAILED);
      await useOperatingHoursStore.getState().loadFromServer();

      const afterFailure = useOperatingHoursStore.getState();
      expect(afterFailure.loadStatus).toBe("error");
      // Not reset to the 09:00–22:00 defaults, and not replaced: the rows are exactly as they were…
      expect(afterFailure.serverDays).toBe(editedDays);
      // …but they are no longer sendable: the last contact with the server failed.
      expect(selectCanSendToDevices(afterFailure)).toBe(false);
      await pressBothSendButtons();
      expectNothingSent();

      opsLoadFromServer.mockResolvedValue(LOADED_FROM_SERVER);
      await useOperatingHoursStore.getState().loadFromServer();

      expect(selectCanSendToDevices(useOperatingHoursStore.getState())).toBe(true);
    });

    it("turns sending off after a failed save to the server as well, until a load or save succeeds", async () => {
      opsLoadFromServer.mockResolvedValue(LOADED_FROM_SERVER);
      await useOperatingHoursStore.getState().loadFromServer();

      opsPushToServer.mockResolvedValue({ ...LOAD_FAILED, message: "Server rejected the update." });
      await useOperatingHoursStore.getState().pushToServer();

      expect(useOperatingHoursStore.getState().loadStatus).toBe("error");
      expect(selectCanSendToDevices(useOperatingHoursStore.getState())).toBe(false);
      await pressBothSendButtons();
      expectNothingSent();

      opsPushToServer.mockResolvedValue(LOADED_FROM_SERVER);
      await useOperatingHoursStore.getState().pushToServer();

      expect(selectCanSendToDevices(useOperatingHoursStore.getState())).toBe(true);
    });

    it("closes again on reset", async () => {
      opsLoadFromServer.mockResolvedValue(LOADED_FROM_SERVER);
      await useOperatingHoursStore.getState().loadFromServer();
      expect(selectCanSendToDevices(useOperatingHoursStore.getState())).toBe(true);

      useOperatingHoursStore.getState().reset();

      expect(selectCanSendToDevices(useOperatingHoursStore.getState())).toBe(false);
    });

    describe("a day that opens and closes at the same minute", () => {
      /** Loaded Mon–Fri 09:00–22:00, weekend closed, with Monday replaced — as the days go on the wire. */
      const loadedWeek = (monday: { openMinutes: number; closeMinutes: number }) => [
        { dayOfWeek: "MON", ...monday },
        ...["TUE", "WED", "THU", "FRI"].map((dayOfWeek) => ({ dayOfWeek, openMinutes: 540, closeMinutes: 1320 })),
        { dayOfWeek: "SAT", openMinutes: 0, closeMinutes: 0 },
        { dayOfWeek: "SUN", openMinutes: 0, closeMinutes: 0 },
      ];

      async function loadFromServerOk() {
        opsLoadFromServer.mockResolvedValue(LOADED_FROM_SERVER);
        await useOperatingHoursStore.getState().loadFromServer();
        opsSendToDevice.mockResolvedValue({ deviceId: 1, success: true, checksum: 1, message: "OK" });
        opsSendToDeviceRange.mockResolvedValue([{ deviceId: 1, success: true, checksum: 1, message: "OK" }]);
      }

      const monday = () => useOperatingHoursStore.getState().serverDays.find((day) => day.dayKey === "MON");

      it("selectSendBlockedReason names what holds sending off — a load that has not succeeded first, then the day", () => {
        const serverDays = useOperatingHoursStore.getState().serverDays;
        const withEqualDay = serverDays.map((day) => (day.dayKey === "MON" ? { ...day, openMinutes: 0, closeMinutes: 0 } : day));
        const reason = (loadStatus: "idle" | "loading" | "loaded" | "error", hasSchedule: boolean, days = serverDays) =>
          selectSendBlockedReason({ loadStatus, schedule: hasSchedule ? schedule() : null, serverDays: days });

        expect(reason("loaded", true)).toBeNull();
        expect(reason("loaded", true, withEqualDay)).toBe("equalTimes");
        expect(reason("idle", false)).toBe("notLoaded");
        expect(reason("loading", true)).toBe("notLoaded");
        expect(reason("loaded", false)).toBe("notLoaded");
        expect(reason("error", true)).toBe("loadFailed");
        // The load is what "서버에서 불러오기" fixes, and it replaces the rows: it is named first.
        expect(reason("error", true, withEqualDay)).toBe("loadFailed");
        expect(reason("idle", false, withEqualDay)).toBe("notLoaded");
      });

      it("refuses to send a loaded schedule while one day does — and does not turn that day into a closed one", async () => {
        await loadFromServerOk();
        expect(selectCanSendToDevices(useOperatingHoursStore.getState())).toBe(true);

        // 00:00–00:00 on an open day: what clearing both time fields of a row leaves behind.
        useOperatingHoursStore.getState().setServerDay("MON", { openMinutes: 0, closeMinutes: 0 });

        expect(monday()).toEqual({ dayKey: "MON", openMinutes: 0, closeMinutes: 0, isClosed: false });
        expect(selectHasEqualTimeDays(useOperatingHoursStore.getState())).toBe(true);
        expect(selectCanSendToDevices(useOperatingHoursStore.getState())).toBe(false);
        expect(selectSendBlockedReason(useOperatingHoursStore.getState())).toBe("equalTimes");
        await pressBothSendButtons();
        expectNothingSent();

        // An equal pair that is not midnight has no meaning on the wire either — here written to
        // two days at once, the way the weekday form writes.
        useOperatingHoursStore.getState().setServerDay("MON", { openMinutes: 540, closeMinutes: 1320 });
        expect(selectCanSendToDevices(useOperatingHoursStore.getState())).toBe(true);
        useOperatingHoursStore.getState().setServerDays(["TUE", "WED"], { openMinutes: 540, closeMinutes: 540 });

        expect(selectSendBlockedReason(useOperatingHoursStore.getState())).toBe("equalTimes");
        await pressBothSendButtons();
        expectNothingSent();
      });

      it.each([
        ["a time changes", { closeMinutes: 1080 }, { openMinutes: 540, closeMinutes: 1080 }],
        ["the 휴무 switch goes on", { isClosed: true }, { openMinutes: 0, closeMinutes: 0 }],
        [
          "the 휴무 switch goes on over 00:00–00:00",
          { openMinutes: 0, closeMinutes: 0, isClosed: true },
          { openMinutes: 0, closeMinutes: 0 },
        ],
      ] as const)("sends again once %s", async (_what, fix, sentMonday) => {
        await loadFromServerOk();
        useOperatingHoursStore.getState().setServerDay("MON", { openMinutes: 540, closeMinutes: 540 });
        await pressBothSendButtons();
        expectNothingSent();

        useOperatingHoursStore.getState().setServerDay("MON", fix);

        expect(selectHasEqualTimeDays(useOperatingHoursStore.getState())).toBe(false);
        expect(selectCanSendToDevices(useOperatingHoursStore.getState())).toBe(true);
        await useOperatingHoursStore.getState().sendToCurrentDevice();
        await useOperatingHoursStore.getState().sendToAllDevices();

        expect(opsSendToDevice).toHaveBeenCalledTimes(1);
        expect(opsSendToDevice).toHaveBeenCalledWith(1, loadedWeek(sentMonday));
        expect(opsSendToDeviceRange).toHaveBeenCalledTimes(1);
        expect(opsSendToDeviceRange).toHaveBeenCalledWith(1, 10, loadedWeek(sentMonday));
      });

      it.each([
        ["closes before it opens (overnight)", { openMinutes: 1320, closeMinutes: 120 }],
        ["closes at midnight after opening (overnight)", { openMinutes: 1320, closeMinutes: 0 }],
        ["closes at 24:00", { openMinutes: 540, closeMinutes: 1440 }],
        ["opens at 24:00 or later", { openMinutes: 1440, closeMinutes: 1500 }],
      ] as const)("refuses to send or save a day that %s", async (_what, hours) => {
        await loadFromServerOk();

        useOperatingHoursStore.getState().setServerDay("MON", hours);

        expect(selectHasEqualTimeDays(useOperatingHoursStore.getState())).toBe(false);
        expect(selectHasInvalidDays(useOperatingHoursStore.getState())).toBe(true);
        expect(selectSendBlockedReason(useOperatingHoursStore.getState())).toBe("invalidTimes");
        await pressBothSendButtons();
        expectNothingSent();
        await useOperatingHoursStore.getState().pushToServer();
        expect(opsPushToServer).not.toHaveBeenCalled();
      });

      it("names equal times before other invalid hours, and the load before either", () => {
        const days = useOperatingHoursStore.getState().serverDays.map((day) =>
          day.dayKey === "MON"
            ? { ...day, openMinutes: 600, closeMinutes: 600 }
            : day.dayKey === "TUE"
              ? { ...day, openMinutes: 1320, closeMinutes: 120 }
              : day,
        );
        expect(selectSendBlockedReason({ loadStatus: "loaded", schedule: schedule(), serverDays: days })).toBe("equalTimes");
        expect(selectSendBlockedReason({ loadStatus: "loaded", schedule: schedule(), serverDays: days.slice(1) })).toBe(
          "invalidTimes",
        );
        expect(selectSendBlockedReason({ loadStatus: "error", schedule: schedule(), serverDays: days.slice(1) })).toBe(
          "loadFailed",
        );
      });

      it("loads overnight hours already stored on the server, shows them, and holds sending off", async () => {
        const stored = schedule({
          days: schedule().days.map((day) => (day.dayOfWeek === "FRI" ? { ...day, openMinutes: 1320, closeMinutes: 120 } : day)),
        });
        opsLoadFromServer.mockResolvedValue({ ...LOADED_FROM_SERVER, schedule: stored });

        await useOperatingHoursStore.getState().loadFromServer();

        const state = useOperatingHoursStore.getState();
        expect(state.loadStatus).toBe("loaded");
        expect(state.serverDays.find((day) => day.dayKey === "FRI")).toEqual({
          dayKey: "FRI",
          openMinutes: 1320,
          closeMinutes: 120,
          isClosed: false,
        });
        expect(selectSendBlockedReason(state)).toBe("invalidTimes");
        await pressBothSendButtons();
        expectNothingSent();
      });

      it("still sends a valid week whose weekend is closed", async () => {
        await loadFromServerOk();
        expect(selectHasInvalidDays(useOperatingHoursStore.getState())).toBe(false);
        await useOperatingHoursStore.getState().sendToCurrentDevice();
        expect(opsSendToDevice).toHaveBeenCalledWith(1, loadedWeek({ openMinutes: 540, closeMinutes: 1320 }));
      });
    });
  });

  describe("isEqualTimeDay", () => {
    const day = (patch: Partial<{ isClosed: boolean; openMinutes: number; closeMinutes: number }>) => ({
      isClosed: false,
      openMinutes: 540,
      closeMinutes: 1320,
      ...patch,
    });

    it("is a day that is not closed and opens and closes at the same minute — 00:00–00:00 and 09:00–09:00 alike", () => {
      expect(isEqualTimeDay(day({ openMinutes: 0, closeMinutes: 0 }))).toBe(true);
      expect(isEqualTimeDay(day({ openMinutes: 540, closeMinutes: 540 }))).toBe(true);
      expect(isEqualTimeDay(day({ openMinutes: 1439, closeMinutes: 1439 }))).toBe(true);
    });

    it("is never a closed day, whatever times its switch keeps", () => {
      expect(isEqualTimeDay(day({ isClosed: true, openMinutes: 0, closeMinutes: 0 }))).toBe(false);
      expect(isEqualTimeDay(day({ isClosed: true, openMinutes: 540, closeMinutes: 540 }))).toBe(false);
      expect(isEqualTimeDay(day({ isClosed: true }))).toBe(false);
    });

    it("is not a day with two different times, overnight (open after close) included", () => {
      expect(isEqualTimeDay(day({}))).toBe(false);
      expect(isEqualTimeDay(day({ openMinutes: 0, closeMinutes: 1 }))).toBe(false);
      expect(isEqualTimeDay(day({ openMinutes: 1320, closeMinutes: 120 }))).toBe(false);
    });
  });

  describe("saving to the server with a day that opens and closes at the same minute", () => {
    async function load() {
      opsLoadFromServer.mockResolvedValue(LOADED_FROM_SERVER);
      await useOperatingHoursStore.getState().loadFromServer();
    }

    it("refuses: nothing is saved, and the load status and the rows are as they were", async () => {
      await load();
      useOperatingHoursStore.getState().setServerDay("TUE", { openMinutes: 0, closeMinutes: 0 });
      const rows = useOperatingHoursStore.getState().serverDays;

      await useOperatingHoursStore.getState().pushToServer();

      expect(opsPushToServer).not.toHaveBeenCalled();
      const state = useOperatingHoursStore.getState();
      expect(state.pushing).toBe(false);
      expect(state.loadStatus).toBe("loaded");
      expect(state.serverDays).toBe(rows);
    });

    it.each([
      ["a time changes", { closeMinutes: 1080 }, { openMinutes: 540, closeMinutes: 1080 }],
      ["the 휴무 switch goes on", { isClosed: true }, { openMinutes: 0, closeMinutes: 0 }],
      [
        "the 휴무 switch goes on over 00:00–00:00",
        { openMinutes: 0, closeMinutes: 0, isClosed: true },
        { openMinutes: 0, closeMinutes: 0 },
      ],
    ] as const)("saves again once %s", async (_what, fix, savedTuesday) => {
      await load();
      opsPushToServer.mockResolvedValue(LOADED_FROM_SERVER);
      useOperatingHoursStore.getState().setServerDay("TUE", { openMinutes: 540, closeMinutes: 540 });
      await useOperatingHoursStore.getState().pushToServer();
      expect(opsPushToServer).not.toHaveBeenCalled();

      useOperatingHoursStore.getState().setServerDay("TUE", fix);
      await useOperatingHoursStore.getState().pushToServer();

      expect(opsPushToServer).toHaveBeenCalledTimes(1);
      expect(opsPushToServer).toHaveBeenCalledWith([
        { dayOfWeek: "MON", openMinutes: 540, closeMinutes: 1320 },
        { dayOfWeek: "TUE", ...savedTuesday },
        ...["WED", "THU", "FRI"].map((dayOfWeek) => ({ dayOfWeek, openMinutes: 540, closeMinutes: 1320 })),
        { dayOfWeek: "SAT", openMinutes: 0, closeMinutes: 0 },
        { dayOfWeek: "SUN", openMinutes: 0, closeMinutes: 0 },
      ]);
    });
  });

  /**
   * A load or a save that lands replaces every row (`serverDays`), so a row edited while one is in
   * flight is overwritten without a word — the rows and the weekday apply button stay off until it
   * ends. The selector is what both read.
   */
  describe("selectServerEditLocked", () => {
    const lock = () => selectServerEditLocked(useOperatingHoursStore.getState());

    async function load() {
      opsLoadFromServer.mockResolvedValue(LOADED_FROM_SERVER);
      await useOperatingHoursStore.getState().loadFromServer();
    }

    it.each([
      [{ loadStatus: "idle", pushing: false }, null],
      [{ loadStatus: "loaded", pushing: false }, null],
      [{ loadStatus: "error", pushing: false }, null],
      [{ loadStatus: "loading", pushing: false }, "loading"],
      [{ loadStatus: "loaded", pushing: true }, "pushing"],
      [{ loadStatus: "error", pushing: true }, "pushing"],
      [{ loadStatus: "loading", pushing: true }, "loading"],
    ] as const)("reads %j as %s", (state, expected) => {
      expect(selectServerEditLocked(state)).toBe(expected);
    });

    it("is free before anything has happened", () => {
      expect(lock()).toBeNull();
    });

    it("is on for the whole of a load and off when it lands", async () => {
      const answer = deferred<OperatingHoursLoadResultDto>();
      opsLoadFromServer.mockReturnValue(answer.promise);

      const loading = useOperatingHoursStore.getState().loadFromServer();
      expect(lock()).toBe("loading");

      answer.resolve(LOADED_FROM_SERVER);
      await loading;
      expect(lock()).toBeNull();
    });

    it("is off again when a load answers that it failed, and when the call itself throws", async () => {
      const failed = deferred<OperatingHoursLoadResultDto>();
      opsLoadFromServer.mockReturnValue(failed.promise);
      const first = useOperatingHoursStore.getState().loadFromServer();
      expect(lock()).toBe("loading");
      failed.resolve(LOAD_FAILED);
      await first;
      expect(lock()).toBeNull();

      const thrown = deferred<OperatingHoursLoadResultDto>();
      opsLoadFromServer.mockReturnValue(thrown.promise);
      const second = useOperatingHoursStore.getState().loadFromServer();
      expect(lock()).toBe("loading");
      thrown.reject(new Error("no tauri backend"));
      await second;
      expect(lock()).toBeNull();
    });

    it("is on for the whole of a save and off when it lands", async () => {
      await load();
      const answer = deferred<OperatingHoursLoadResultDto>();
      opsPushToServer.mockReturnValue(answer.promise);

      const saving = useOperatingHoursStore.getState().pushToServer();
      expect(lock()).toBe("pushing");

      answer.resolve(LOADED_FROM_SERVER);
      await saving;
      expect(lock()).toBeNull();
    });

    it("is off again when a save answers that it failed, and when the call itself throws", async () => {
      await load();
      const failed = deferred<OperatingHoursLoadResultDto>();
      opsPushToServer.mockReturnValue(failed.promise);
      const first = useOperatingHoursStore.getState().pushToServer();
      expect(lock()).toBe("pushing");
      failed.resolve({ ...LOAD_FAILED, message: "Server rejected the update." });
      await first;
      expect(lock()).toBeNull();

      const thrown = deferred<OperatingHoursLoadResultDto>();
      opsPushToServer.mockReturnValue(thrown.promise);
      const second = useOperatingHoursStore.getState().pushToServer();
      expect(lock()).toBe("pushing");
      thrown.reject(new Error("no tauri backend"));
      await second;
      expect(lock()).toBeNull();
    });

    it("is never on for a save that was refused because a day opens and closes at the same minute", async () => {
      await load();
      useOperatingHoursStore.getState().setServerDay("TUE", { openMinutes: 540, closeMinutes: 540 });

      await useOperatingHoursStore.getState().pushToServer();

      expect(opsPushToServer).not.toHaveBeenCalled();
      expect(lock()).toBeNull();
    });
  });

  describe("unsaved edits", () => {
    const hasUnsavedEdits = () => selectHasUnsavedEdits(useOperatingHoursStore.getState());

    async function load() {
      opsLoadFromServer.mockResolvedValue(LOADED_FROM_SERVER);
      await useOperatingHoursStore.getState().loadFromServer();
    }

    it("is clean on a page that was only opened, before and after the first load", async () => {
      expect(hasUnsavedEdits()).toBe(false);

      await load();

      expect(hasUnsavedEdits()).toBe(false);
    });

    it("turns on with an edit to a row and off again when the edit is undone by hand", async () => {
      await load();

      useOperatingHoursStore.getState().setServerDay("MON", { openMinutes: 600 });
      expect(hasUnsavedEdits()).toBe(true);

      useOperatingHoursStore.getState().setServerDay("MON", { openMinutes: 540 });
      expect(hasUnsavedEdits()).toBe(false);
    });

    it("counts closing an open day and opening a closed one", async () => {
      await load();

      useOperatingHoursStore.getState().setServerDay("MON", { isClosed: true });
      expect(hasUnsavedEdits()).toBe(true);
      useOperatingHoursStore.getState().setServerDay("MON", { isClosed: false });
      expect(hasUnsavedEdits()).toBe(false);

      // Sat is closed on the server: opening it would save 09:00–22:00 for a day that is closed.
      useOperatingHoursStore.getState().setServerDay("SAT", { isClosed: false });
      expect(hasUnsavedEdits()).toBe(true);
    });

    it("counts the weekday apply form's edit", async () => {
      await load();

      useOperatingHoursStore.getState().setServerDays(["SAT", "SUN"], {
        isClosed: false,
        openMinutes: 600,
        closeMinutes: 1080,
      });

      expect(hasUnsavedEdits()).toBe(true);
    });

    it("does not count the times a closed day keeps behind its closed switch", async () => {
      await load();

      useOperatingHoursStore.getState().setServerDay("SAT", { openMinutes: 600, closeMinutes: 1080 });

      expect(useOperatingHoursStore.getState().serverDays.find((day) => day.dayKey === "SAT")?.isClosed).toBe(true);
      expect(hasUnsavedEdits()).toBe(false);
    });

    it("compares against the initial rows until a load succeeds — a failed load alone is not an edit", async () => {
      opsLoadFromServer.mockResolvedValue(LOAD_FAILED);
      await useOperatingHoursStore.getState().loadFromServer();

      expect(useOperatingHoursStore.getState().loadStatus).toBe("error");
      expect(hasUnsavedEdits()).toBe(false);

      useOperatingHoursStore.getState().setServerDay("MON", { closeMinutes: 1200 });
      expect(hasUnsavedEdits()).toBe(true);
    });

    it("keeps comparing against the loaded schedule after a failed reload", async () => {
      await load();
      useOperatingHoursStore.getState().setServerDay("MON", { openMinutes: 600 });

      opsLoadFromServer.mockResolvedValue(LOAD_FAILED);
      await useOperatingHoursStore.getState().loadFromServer();

      expect(useOperatingHoursStore.getState().loadStatus).toBe("error");
      expect(hasUnsavedEdits()).toBe(true);

      useOperatingHoursStore.getState().setServerDay("MON", { openMinutes: 540 });
      expect(hasUnsavedEdits()).toBe(false);
    });

    it("is clean again once a load replaces the rows", async () => {
      await load();
      useOperatingHoursStore.getState().setServerDay("MON", { openMinutes: 600 });
      expect(hasUnsavedEdits()).toBe(true);

      await load();

      expect(hasUnsavedEdits()).toBe(false);
    });

    it("is clean after a save to the server succeeds, and stays on after one fails", async () => {
      await load();
      useOperatingHoursStore.getState().setServerDay("MON", { openMinutes: 600 });

      opsPushToServer.mockResolvedValue({ ...LOAD_FAILED, message: "Server rejected the update." });
      await useOperatingHoursStore.getState().pushToServer();
      expect(hasUnsavedEdits()).toBe(true);

      opsPushToServer.mockResolvedValue({
        ...LOADED_FROM_SERVER,
        schedule: schedule({
          days: schedule().days.map((day) => (day.dayOfWeek === "MON" ? { ...day, openMinutes: 600 } : day)),
        }),
      });
      await useOperatingHoursStore.getState().pushToServer();

      expect(useOperatingHoursStore.getState().serverDays.find((day) => day.dayKey === "MON")?.openMinutes).toBe(600);
      expect(hasUnsavedEdits()).toBe(false);
    });

    it("is clean again on reset, which is what leaving the page does", async () => {
      await load();
      useOperatingHoursStore.getState().setServerDay("MON", { openMinutes: 600 });

      useOperatingHoursStore.getState().reset();

      expect(hasUnsavedEdits()).toBe(false);
    });
  });

  describe("v2 editing foundations", () => {
    const state = () => useOperatingHoursStore.getState();
    const day = (key: string) => state().serverDays.find((d) => d.dayKey === key);

    async function load() {
      opsLoadFromServer.mockResolvedValue(LOADED_FROM_SERVER);
      await state().loadFromServer();
    }

    /** Device rows as the loaded schedule, except Sunday open 11:00–20:00 where the server is closed. */
    async function readDeviceWithSundayOpen() {
      deviceGetOperatingHours.mockResolvedValue({
        success: true,
        message: "OK",
        schedule: {
          timezoneOffsetMinutes: 540,
          checksum: 1,
          days: [
            ...schedule().days.filter((d) => d.dayOfWeek !== "SUN"),
            { dayOfWeek: "SUN", openMinutes: 660, closeMinutes: 1200 },
          ],
        },
      } satisfies OperatingHoursDeviceReadDto);
      await state().loadCurrentDevice();
    }
    const deviceDiff = (key: string) => state().deviceDays.find((d) => d.dayKey === key)?.isDiff;

    describe("selectDirtyDayKeys", () => {
      it("lists the edited days Monday first and is empty once they match the saved schedule again", async () => {
        await load();
        expect(selectDirtyDayKeys(state())).toEqual([]);

        state().setServerDay("SUN", { isClosed: false });
        state().setServerDay("TUE", { closeMinutes: 1260 });
        expect(selectDirtyDayKeys(state())).toEqual(["TUE", "SUN"]);
        expect(selectHasUnsavedEdits(state())).toBe(true);

        state().setServerDay("TUE", { closeMinutes: 1320 });
        state().setServerDay("SUN", { isClosed: true });
        expect(selectDirtyDayKeys(state())).toEqual([]);
        expect(selectHasUnsavedEdits(state())).toBe(false);
      });

      it("does not count the times a closed day keeps behind its switch", async () => {
        await load();
        state().setServerDay("SAT", { openMinutes: 600 });
        expect(selectDirtyDayKeys(state())).toEqual([]);
      });
    });

    describe("undo history", () => {
      it("keeps a run of changes to one day's same time field as one step", async () => {
        await load();
        // A time input fires per segment: 22:00 → 21:00 → 21:30 is one edit to the operator.
        state().setServerDay("MON", { closeMinutes: 1260 });
        state().setServerDay("MON", { closeMinutes: 1290 });
        expect(state().serverEditHistory).toHaveLength(1);

        state().undoServerEdit();
        expect(day("MON")?.closeMinutes).toBe(1320);
        expect(state().serverEditHistory).toHaveLength(0);
      });

      it("starts a new step for another field, another day, a switch flip, or each weekday apply", async () => {
        await load();
        state().setServerDay("MON", { closeMinutes: 1260 });
        state().setServerDay("MON", { openMinutes: 600 });
        state().setServerDay("TUE", { openMinutes: 600 });
        state().setServerDay("TUE", { isClosed: true });
        state().setServerDay("TUE", { isClosed: false });
        state().setServerDays(["WED", "THU"], { openMinutes: 660 });
        state().setServerDays(["WED", "THU"], { openMinutes: 690 });
        expect(state().serverEditHistory).toHaveLength(7);

        state().undoServerEdit();
        expect(day("WED")?.openMinutes).toBe(660);
        state().undoServerEdit();
        expect(day("WED")?.openMinutes).toBe(540);
        state().undoServerEdit();
        expect(day("TUE")?.isClosed).toBe(true);
      });

      it("takes no step for an edit that changes nothing", async () => {
        await load();
        state().setServerDay("MON", { openMinutes: 540 });
        state().setServerDays([], { isClosed: true });
        expect(state().serverEditHistory).toHaveLength(0);
      });

      it(`keeps only the last ${OPS_EDIT_HISTORY_LIMIT} steps`, async () => {
        await load();
        for (let i = 1; i <= OPS_EDIT_HISTORY_LIMIT + 5; i += 1) {
          state().setServerDay("MON", { isClosed: i % 2 === 1 });
        }
        expect(state().serverEditHistory).toHaveLength(OPS_EDIT_HISTORY_LIMIT);

        for (let i = 0; i < OPS_EDIT_HISTORY_LIMIT + 5; i += 1) state().undoServerEdit();
        // The oldest five steps fell off: the earliest reachable rows are after flip 5 (closed).
        expect(day("MON")?.isClosed).toBe(true);
        expect(state().serverEditHistory).toHaveLength(0);
      });

      it("is emptied by a successful load, a successful save and reset — not by a failed load", async () => {
        await load();
        state().setServerDay("MON", { openMinutes: 600 });
        opsLoadFromServer.mockResolvedValueOnce(LOAD_FAILED);
        await state().loadFromServer();
        expect(state().serverEditHistory).toHaveLength(1);

        await load();
        expect(state().serverEditHistory).toHaveLength(0);

        state().setServerDay("MON", { openMinutes: 600 });
        opsPushToServer.mockResolvedValue({ ...LOADED_FROM_SERVER, schedule: schedule() });
        await state().pushToServer();
        expect(state().serverEditHistory).toHaveLength(0);

        state().setServerDay("MON", { openMinutes: 600 });
        state().reset();
        expect(state().serverEditHistory).toHaveLength(0);
        expect(state().serverEditGroup).toBeNull();
      });

      it("does not undo while a load or a save is under way, or with nothing to undo", async () => {
        state().undoServerEdit();
        expect(state().serverEditHistory).toHaveLength(0);

        await load();
        state().setServerDay("MON", { openMinutes: 600 });

        const pendingLoad = deferred<OperatingHoursLoadResultDto>();
        opsLoadFromServer.mockReturnValueOnce(pendingLoad.promise);
        const loading = state().loadFromServer();
        state().undoServerEdit();
        state().discardServerEdits();
        state().revertServerDay("MON");
        expect(day("MON")?.openMinutes).toBe(600);
        pendingLoad.resolve(LOAD_FAILED);
        await loading;

        useOperatingHoursStore.setState({ pushing: true });
        state().undoServerEdit();
        expect(day("MON")?.openMinutes).toBe(600);
        expect(state().serverEditHistory).toHaveLength(1);
      });
    });

    describe("discarding and reverting", () => {
      it("discards every edit back to the saved schedule, as one undoable step", async () => {
        await load();
        state().setServerDay("MON", { openMinutes: 600 });
        state().setServerDay("SUN", { isClosed: false });

        state().discardServerEdits();
        expect(selectDirtyDayKeys(state())).toEqual([]);
        expect(day("SUN")?.isClosed).toBe(true);

        state().undoServerEdit();
        expect(selectDirtyDayKeys(state())).toEqual(["MON", "SUN"]);
      });

      it("discards back to the initial 09:00–22:00 rows when nothing was loaded", () => {
        state().setServerDay("MON", { openMinutes: 600, closeMinutes: 1200 });
        state().discardServerEdits();
        expect(day("MON")).toEqual({ dayKey: "MON", openMinutes: 540, closeMinutes: 1320, isClosed: false });
      });

      it("reverts one day only", async () => {
        await load();
        state().setServerDay("MON", { openMinutes: 600 });
        state().setServerDay("TUE", { openMinutes: 600 });

        state().revertServerDay("MON");
        expect(selectDirtyDayKeys(state())).toEqual(["TUE"]);

        state().undoServerEdit();
        expect(selectDirtyDayKeys(state())).toEqual(["MON", "TUE"]);
      });
    });

    describe("device rows follow the on-screen rows", () => {
      it("re-judges a device's rows and badge on every edit, undo and discard", async () => {
        await load();
        await readDeviceWithSundayOpen();
        expect(deviceDiff("SUN")).toBe(true);
        expect(state().deviceStatusBadge).toBe("diff");

        state().setServerDays(["SUN"], { isClosed: false, openMinutes: 660, closeMinutes: 1200 });
        expect(deviceDiff("SUN")).toBe(false);
        expect(state().deviceStatusBadge).toBe("ok");

        state().setServerDay("MON", { isClosed: true });
        expect(deviceDiff("MON")).toBe(true);
        expect(state().deviceStatusBadge).toBe("diff");

        state().undoServerEdit();
        expect(deviceDiff("MON")).toBe(false);
        expect(state().deviceStatusBadge).toBe("ok");

        state().discardServerEdits();
        expect(deviceDiff("SUN")).toBe(true);
        expect(state().deviceStatusBadge).toBe("diff");
      });

      it("leaves an unread device as it was", async () => {
        await load();
        state().setServerDay("MON", { openMinutes: 600 });
        expect(state().deviceStatusBadge).toBe("idle");
        expect(state().deviceDays.every((d) => !d.hasData && !d.isDiff)).toBe(true);
      });
    });

    describe("results kept for the screen", () => {
      it("keeps each device's outcome of a batch send, and drops it when the next one starts or is rejected", async () => {
        await load();
        state().setDeviceRange(1, 2);
        deviceGetOperatingHours.mockResolvedValue({ success: false, schedule: null, message: "x" });
        opsSendToDeviceRange.mockResolvedValueOnce([
          { deviceId: 1, success: true, checksum: 1, message: "OK" },
          { deviceId: 2, success: false, checksum: 0, message: "Checksum mismatch." },
        ] satisfies OperatingHoursWriteResultDto[]);
        await state().sendToAllDevices();
        expect(state().batchSendResults).toEqual([
          { deviceId: 1, success: true },
          { deviceId: 2, success: false },
        ]);

        const pending = deferred<OperatingHoursWriteResultDto[]>();
        opsSendToDeviceRange.mockReturnValueOnce(pending.promise);
        const next = state().sendToAllDevices();
        expect(state().batchSendResults).toEqual([]);
        pending.reject(new Error("Not connected to a serial port"));
        await next;
        expect(state().batchSendResults).toEqual([]);
      });

      it("keeps the outcome of a single send with the device it went to", async () => {
        await load();
        state().setCurrentDeviceId(3);
        deviceGetOperatingHours.mockResolvedValue({ success: false, schedule: null, message: "x" });
        opsSendToDevice.mockResolvedValueOnce({ deviceId: 3, success: true, checksum: 1, message: "OK" });
        await state().sendToCurrentDevice();
        expect(state().deviceSendResult).toEqual({ deviceId: 3, success: true, message: "OK", at: expect.any(Number) });
        expect(state().deviceSendMessage).toBe("OK");

        opsSendToDevice.mockRejectedValueOnce(new Error("Not connected to a serial port"));
        await state().sendToCurrentDevice();
        expect(state().deviceSendResult).toEqual({
          deviceId: 3,
          success: false,
          message: "Not connected to a serial port",
          at: expect.any(Number),
        });
      });

      it("stamps a successful save, and forgets it when a load starts or a save fails", async () => {
        await load();
        expect(state().serverSavedAt).toBeNull();
        opsPushToServer.mockResolvedValue({ ...LOADED_FROM_SERVER, schedule: schedule() });
        const before = Date.now();
        await state().pushToServer();
        expect(state().serverSavedAt).toBeGreaterThanOrEqual(before);

        const pendingLoad = deferred<OperatingHoursLoadResultDto>();
        opsLoadFromServer.mockReturnValueOnce(pendingLoad.promise);
        const loading = state().loadFromServer();
        expect(state().serverSavedAt).toBeNull();
        pendingLoad.resolve(LOADED_FROM_SERVER);
        await loading;

        await state().pushToServer();
        expect(state().serverSavedAt).not.toBeNull();
        opsPushToServer.mockResolvedValueOnce(LOAD_FAILED);
        await state().pushToServer();
        expect(state().serverSavedAt).toBeNull();
      });

      it("reopens the last compare results, stamped only when they are compare-all results", async () => {
        state().reopenCompare();
        expect(state().compareOpen).toBe(false);

        opsCompareDeviceRange.mockResolvedValueOnce([{ deviceId: 1, status: "match", days: [], message: "OK", deviceTimezoneOffsetMinutes: null, expectedTimezoneOffsetMinutes: null, timezoneOffsetMismatch: false }]);
        const before = Date.now();
        await state().compareAllDevices();
        expect(state().compareFinishedAt).toBeGreaterThanOrEqual(before);

        state().closeCompare();
        state().reopenCompare();
        expect(state().compareOpen).toBe(true);
        expect(state().compareIsBatch).toBe(true);

        opsCompareDevice.mockResolvedValueOnce({ deviceId: 1, status: "diff", days: [], message: "OK", deviceTimezoneOffsetMinutes: null, expectedTimezoneOffsetMinutes: null, timezoneOffsetMismatch: false });
        await state().compareCurrentDevice();
        expect(state().compareFinishedAt).toBeNull();
      });
    });
  });

  describe("an answer that arrives after the page was reset", () => {
    const state = () => useOperatingHoursStore.getState();
    /** Every field as `reset()` left it — functions included, they never change. */
    let fresh: ReturnType<typeof state>;

    function leavePage() {
      state().reset();
      fresh = { ...state() };
    }

    beforeEach(async () => {
      opsLoadFromServer.mockResolvedValue(LOADED_FROM_SERVER);
      await state().loadFromServer();
      deviceGetOperatingHours.mockResolvedValue({ success: true, schedule: schedule(), message: "OK" });
    });

    it("a send to every device writes nothing and reads no device back", async () => {
      const pending = deferred<OperatingHoursWriteResultDto[]>();
      opsSendToDeviceRange.mockReturnValueOnce(pending.promise);
      const sending = state().sendToAllDevices();
      expect(state().isBatchInProgress).toBe(true);

      leavePage();
      pending.resolve([{ deviceId: 1, success: true, checksum: 1, message: "OK" }]);
      await sending;

      expect(deviceGetOperatingHours).not.toHaveBeenCalled();
      expect(state()).toStrictEqual(fresh);
      expect(state().isBatchInProgress).toBe(false);
      expect(state().batchSendResults).toEqual([]);
      expect(state().batchResultMessage).toBe("");
    });

    it("a send to every device that fails writes no error and reads no device back", async () => {
      const pending = deferred<OperatingHoursWriteResultDto[]>();
      opsSendToDeviceRange.mockReturnValueOnce(pending.promise);
      const sending = state().sendToAllDevices();

      leavePage();
      pending.reject(new Error("Not connected to a serial port"));
      await sending;

      expect(deviceGetOperatingHours).not.toHaveBeenCalled();
      expect(state()).toStrictEqual(fresh);
    });

    it("a send to the current device writes nothing and reads no device back", async () => {
      const pending = deferred<OperatingHoursWriteResultDto>();
      opsSendToDevice.mockReturnValueOnce(pending.promise);
      const sending = state().sendToCurrentDevice();
      expect(state().deviceSending).toBe(true);

      leavePage();
      pending.resolve({ deviceId: 1, success: true, checksum: 1, message: "OK" });
      await sending;

      expect(deviceGetOperatingHours).not.toHaveBeenCalled();
      expect(state()).toStrictEqual(fresh);
      expect(state().deviceSendResult).toBeNull();
    });

    it("a compare of every device opens no results", async () => {
      const pending = deferred<OperatingHoursCompareResultDto[]>();
      opsCompareDeviceRange.mockReturnValueOnce(pending.promise);
      const comparing = state().compareAllDevices();

      leavePage();
      pending.resolve([{ deviceId: 1, status: "match", days: [], message: "OK", deviceTimezoneOffsetMinutes: null, expectedTimezoneOffsetMinutes: null, timezoneOffsetMismatch: false }]);
      await comparing;

      expect(state()).toStrictEqual(fresh);
      expect(state().compareOpen).toBe(false);
      expect(state().compareResults).toEqual([]);
    });

    it("a compare of the current device opens no results", async () => {
      const pending = deferred<OperatingHoursCompareResultDto>();
      opsCompareDevice.mockReturnValueOnce(pending.promise);
      const comparing = state().compareCurrentDevice();

      leavePage();
      pending.resolve({ deviceId: 1, status: "diff", days: [], message: "OK", deviceTimezoneOffsetMinutes: null, expectedTimezoneOffsetMinutes: null, timezoneOffsetMismatch: false });
      await comparing;

      expect(state()).toStrictEqual(fresh);
    });

    it("a server load leaves the default rows", async () => {
      const pending = deferred<OperatingHoursLoadResultDto>();
      opsLoadFromServer.mockReturnValueOnce(pending.promise);
      const loading = state().loadFromServer();

      leavePage();
      pending.resolve({ ...LOADED_FROM_SERVER, schedule: schedule({ storeId: "store-9" }) });
      await loading;

      expect(state()).toStrictEqual(fresh);
      expect(state().loadStatus).toBe("idle");
      expect(state().schedule).toBeNull();
      expect(state().serverDays.every((day) => day.openMinutes === 540 && day.closeMinutes === 1320 && !day.isClosed)).toBe(true);
    });

    it("a save to the server leaves the default rows", async () => {
      const pending = deferred<OperatingHoursLoadResultDto>();
      opsPushToServer.mockReturnValueOnce(pending.promise);
      const saving = state().pushToServer();

      leavePage();
      pending.resolve({ ...LOADED_FROM_SERVER, schedule: schedule({ checksum: 456 }) });
      await saving;

      expect(state()).toStrictEqual(fresh);
      expect(state().pushing).toBe(false);
    });

    it("without a reset, a send still reads the current device back", async () => {
      const pending = deferred<OperatingHoursWriteResultDto[]>();
      opsSendToDeviceRange.mockReturnValueOnce(pending.promise);
      const sending = state().sendToAllDevices();

      pending.resolve([{ deviceId: 1, success: true, checksum: 1, message: "OK" }]);
      await sending;

      expect(deviceGetOperatingHours).toHaveBeenCalledTimes(1);
      expect(deviceGetOperatingHours).toHaveBeenCalledWith(1);
      expect(state().batchResultMessage).toBe("1/1");
      expect(state().deviceStatusBadge).toBe("ok");
    });
  });

  describe("overlapping server loads", () => {
    const state = () => useOperatingHoursStore.getState();

    it("the last one started wins, even when an older one answers after it", async () => {
      const older = deferred<OperatingHoursLoadResultDto>();
      const newer = deferred<OperatingHoursLoadResultDto>();
      opsLoadFromServer.mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);
      const loadingOlder = state().loadFromServer();
      const loadingNewer = state().loadFromServer();

      newer.resolve({ ...LOADED_FROM_SERVER, schedule: schedule({ checksum: 2 }) });
      await loadingNewer;
      older.resolve(LOAD_FAILED);
      await loadingOlder;

      expect(state().loadStatus).toBe("loaded");
      expect(state().schedule?.checksum).toBe(2);
    });

    it("an older one answering first leaves the newer one loading", async () => {
      const older = deferred<OperatingHoursLoadResultDto>();
      const newer = deferred<OperatingHoursLoadResultDto>();
      opsLoadFromServer.mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);
      const loadingOlder = state().loadFromServer();
      const loadingNewer = state().loadFromServer();

      older.resolve({ ...LOADED_FROM_SERVER, schedule: schedule({ checksum: 1 }) });
      await loadingOlder;
      expect(state().loadStatus).toBe("loading");
      expect(state().schedule).toBeNull();

      newer.resolve({ ...LOADED_FROM_SERVER, schedule: schedule({ checksum: 2 }) });
      await loadingNewer;
      expect(state().schedule?.checksum).toBe(2);
    });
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

describe("the dashboard's last-applied record (q10-c5-5)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    useOperatingHoursStore.getState().reset();
    opsLoadFromServer.mockResolvedValue(LOADED_FROM_SERVER);
    deviceGetOperatingHours.mockResolvedValue({ success: false, schedule: null, message: "x" });
  });

  afterEach(() => {
    useOperatingHoursStore.getState().reset();
    localStorage.clear();
  });

  it("is written when a batch send's tally comes in, fingerprinting the rows that were sent", async () => {
    await useOperatingHoursStore.getState().loadFromServer();
    useOperatingHoursStore.getState().setDeviceRange(1, 3);
    opsSendToDeviceRange.mockResolvedValue([
      { deviceId: 1, success: true, checksum: 1, message: "OK" },
      { deviceId: 2, success: false, checksum: 0, message: "Checksum mismatch." },
      { deviceId: 3, success: true, checksum: 1, message: "OK" },
    ]);

    await useOperatingHoursStore.getState().sendToAllDevices();

    const record = readApplyRecord();
    expect(record).toEqual({
      storeId: "store-1",
      at: useOperatingHoursStore.getState().batchSendFinishedAt,
      ok: false,
      total: 3,
      failedIds: [2],
      scheduleFingerprint: scheduleFingerprint(schedule().days),
    });
  });

  it("is written ok for a single-device send that succeeded", async () => {
    await useOperatingHoursStore.getState().loadFromServer();
    opsSendToDevice.mockResolvedValue({ deviceId: 1, success: true, checksum: 1, message: "OK" });

    await useOperatingHoursStore.getState().sendToCurrentDevice();

    expect(readApplyRecord()).toMatchObject({ storeId: "store-1", ok: true, total: 1, failedIds: [] });
  });

  it("is not written by a batch whose answer lands after reset()", async () => {
    await useOperatingHoursStore.getState().loadFromServer();
    const pending = deferred<OperatingHoursWriteResultDto[]>();
    opsSendToDeviceRange.mockReturnValueOnce(pending.promise);

    const sendAll = useOperatingHoursStore.getState().sendToAllDevices();
    useOperatingHoursStore.getState().reset();
    pending.resolve([{ deviceId: 1, success: true, checksum: 1, message: "OK" }]);
    await sendAll;

    expect(readApplyRecord()).toBeNull();
  });

  it("is not written by a batch whose IPC call was rejected", async () => {
    await useOperatingHoursStore.getState().loadFromServer();
    opsSendToDeviceRange.mockRejectedValue(new Error("Not connected to a serial port"));

    await useOperatingHoursStore.getState().sendToAllDevices();

    expect(readApplyRecord()).toBeNull();
  });
});
