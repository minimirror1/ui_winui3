import { deviceReadScheduleFile, opsCompareDevice, opsSendToDevice } from "@/ipc/operatingHours";
import { OPS_DAY_META } from "@/routes/operating-hours/dayMeta";
import { classifyDeviceReadFailure } from "@/routes/operating-hours/opsErrorKey";
import { useDateOverrideStore } from "@/stores/dateOverride";
import { forgetDeviceRead, isLatestDeviceRead, leftSince, nextDeviceReadSeq } from "./guards";
import { recordApply } from "./lastApply";
import { mergeWeeklyWithOverrides } from "./overrideMerge";
import { freshConflict, settleConflict } from "./overrideSlice";
import { computeIsDiff, emptyDeviceDays, messageOf, toDayDtos } from "./rows";
import { selectCanSendToDevices } from "./selectors";
import type { OpsDeviceDay, OpsSlice } from "./types";

/** The device pane for one device: selection, read, send, compare, and the compare dialog. */
export const createDeviceSlice: OpsSlice<
  | "refreshDeviceDiffs"
  | "setDeviceRange"
  | "setCurrentDeviceId"
  | "navigatePrevDevice"
  | "navigateNextDevice"
  | "loadCurrentDevice"
  | "sendToCurrentDevice"
  | "compareCurrentDevice"
  | "closeCompare"
  | "reopenCompare"
> = (set, get) => ({
  /** `RefreshDeviceDiffs` — re-evaluate already-loaded device rows against the current server days. */
  refreshDeviceDiffs: () =>
    set((state) => {
      let anyDiff = false;
      const deviceDays = state.deviceDays.map((day) => {
        if (!day.hasData) {
          return day;
        }
        const server = state.serverDays.find((s) => s.dayKey === day.dayKey);
        const isDiff = server ? computeIsDiff(server, day) : false;
        anyDiff = anyDiff || isDiff;
        return { ...day, isDiff };
      });
      const anyData = deviceDays.some((day) => day.hasData);
      return {
        deviceDays,
        deviceStatusBadge: anyData ? (anyDiff ? "diff" : "ok") : state.deviceStatusBadge,
      };
    }),

  setDeviceRange: (from, to) =>
    set((state) => {
      let currentDeviceId = state.currentDeviceId;
      if (currentDeviceId < from) currentDeviceId = from;
      if (currentDeviceId > to) currentDeviceId = to;
      return {
        deviceRangeFrom: from,
        deviceRangeTo: to,
        currentDeviceId,
        // Clamped onto another device, and nothing is read for it: the pane starts clean.
        ...(currentDeviceId === state.currentDeviceId ? {} : forgetDeviceRead()),
      };
    }),

  setCurrentDeviceId: (deviceId) => {
    set({ currentDeviceId: deviceId, ...forgetDeviceRead() });
    void get().loadCurrentDevice();
  },

  navigatePrevDevice: () => {
    const { currentDeviceId, deviceRangeFrom } = get();
    if (currentDeviceId > deviceRangeFrom) {
      get().setCurrentDeviceId(currentDeviceId - 1);
    }
  },

  navigateNextDevice: () => {
    const { currentDeviceId, deviceRangeTo } = get();
    if (currentDeviceId < deviceRangeTo) {
      get().setCurrentDeviceId(currentDeviceId + 1);
    }
  },

  /**
   * Reads the selected device's `Setting/MT_SC.TXT` — a read, never a write; what the "Re-read device"
   * button and the read-back after a send both run.
   */
  loadCurrentDevice: async () => {
    const deviceId = get().currentDeviceId;
    const readSeq = nextDeviceReadSeq();
    set({ deviceReading: true });
    // An answer is old news once the pane has moved on (see `deviceReadSeq`). A selection that
    // moved with no one noticing — a direct state write — is caught by the ID check instead; no
    // newer read exists to end `deviceReading` then, so dropping the answer ends it.
    const isStale = () => {
      if (!isLatestDeviceRead(readSeq)) {
        return true;
      }
      if (get().currentDeviceId === deviceId) {
        return false;
      }
      set(forgetDeviceRead());
      return true;
    };
    try {
      const result = await deviceReadScheduleFile(deviceId);
      if (isStale()) {
        return;
      }
      if (!result.success) {
        set({
          deviceReading: false,
          deviceReadAt: Date.now(),
          deviceReadError: classifyDeviceReadFailure(result.message),
          deviceStatusBadge: "err",
          deviceDays: emptyDeviceDays(),
          deviceStatusMessage: result.message,
        });
        return;
      }

      const byKey = new Map(result.days.map((day) => [day.dayOfWeek, day]));
      const serverDays = get().serverDays;
      let anyDiff = false;
      let anyData = false;
      const deviceDays: OpsDeviceDay[] = OPS_DAY_META.map((meta) => {
        const day = byKey.get(meta.key);
        if (!day) {
          return {
            dayKey: meta.key,
            openMinutes: 0,
            closeMinutes: 0,
            isClosed: false,
            hasData: false,
            isDiff: false,
          };
        }
        anyData = true;
        const isClosed = day.openMinutes === 0 && day.closeMinutes === 0;
        const server = serverDays.find((s) => s.dayKey === meta.key);
        const isDiff = server
          ? computeIsDiff(server, { openMinutes: day.openMinutes, closeMinutes: day.closeMinutes, isClosed })
          : false;
        anyDiff = anyDiff || isDiff;
        return {
          dayKey: meta.key,
          openMinutes: day.openMinutes,
          closeMinutes: day.closeMinutes,
          isClosed,
          hasData: true,
          isDiff,
        };
      });

      set({
        deviceReading: false,
        deviceReadAt: Date.now(),
        deviceReadError: anyData ? null : "notStored",
        deviceDays,
        deviceStatusBadge: anyData ? (anyDiff ? "diff" : "ok") : "err",
        deviceStatusMessage: result.message,
      });
    } catch (error) {
      if (isStale()) {
        return;
      }
      // The call itself was rejected — no link to ask the device over, so no response either.
      set({
        deviceReading: false,
        deviceReadAt: Date.now(),
        deviceReadError: "noResponse",
        deviceStatusBadge: "err",
        deviceDays: emptyDeviceDays(),
        deviceStatusMessage: messageOf(error),
      });
    }
  },

  sendToCurrentDevice: async (answer) => {
    // The same gate as the disabled buttons: with no loaded schedule there is nothing to send but
    // the initial 09:00–22:00 rows, and a row with equal open and close times would go out as a
    // closed day — so a call that gets past the UI still reaches no device.
    if (!selectCanSendToDevices(get())) {
      return;
    }
    const deviceId = get().currentDeviceId;
    const { storeId, serverDays } = get();
    const left = leftSince();
    set({ deviceSending: true });
    if (!answer) {
      const overrideConflict = await freshConflict("one", [deviceId]);
      if (left()) {
        return;
      }
      if (overrideConflict) {
        set({ deviceSending: false, overrideConflict });
        return;
      }
    }
    const lines = useDateOverrideStore.getState().snapshot?.lineView.filter((line) => line.deviceId === deviceId);
    const days = toDayDtos(serverDays);
    const sentDays =
      answer?.choice === "keepOverrides" ? toDayDtos(mergeWeeklyWithOverrides(serverDays, lines ?? [])) : days;
    try {
      const result = await opsSendToDevice(deviceId, sentDays);
      if (answer && result.success) {
        await settleConflict(answer, [deviceId], serverDays);
      }
      if (left()) {
        return;
      }
      const at = Date.now();
      set({
        deviceSending: false,
        deviceSendMessage: result.message,
        deviceSendResult: { deviceId, success: result.success, message: result.message, at },
      });
      recordApply(storeId, days, at, [{ deviceId, success: result.success }]);
    } catch (error) {
      if (left()) {
        return;
      }
      const message = messageOf(error);
      const at = Date.now();
      set({ deviceSending: false, deviceSendMessage: message, deviceSendResult: { deviceId, success: false, message, at } });
      recordApply(storeId, days, at, [{ deviceId, success: false }]);
    }
    await get().loadCurrentDevice();
  },

  compareCurrentDevice: async () => {
    // Captured before the await: the error row names the device that was asked, even if ‹ › or the
    // selector moved on meanwhile. Such a result still opens (only a page leave drops it).
    const deviceId = get().currentDeviceId;
    const left = leftSince();
    set({ compareBusy: true });
    try {
      const result = await opsCompareDevice(deviceId, toDayDtos(get().serverDays));
      if (left()) {
        return;
      }
      set({
        compareBusy: false,
        compareOpen: true,
        compareIsBatch: false,
        compareResults: [result],
        compareFinishedAt: null,
      });
    } catch (error) {
      if (left()) {
        return;
      }
      set({
        compareBusy: false,
        compareOpen: true,
        compareIsBatch: false,
        compareFinishedAt: null,
        compareResults: [
          {
            deviceId,
            status: "error",
            days: [],
            message: messageOf(error),
            deviceTimezoneOffsetMinutes: null,
            expectedTimezoneOffsetMinutes: null,
            timezoneOffsetMismatch: false,
          },
        ],
      });
    }
  },

  closeCompare: () => set({ compareOpen: false }),

  reopenCompare: () => {
    if (get().compareResults.length > 0) {
      set({ compareOpen: true });
    }
  },
});
