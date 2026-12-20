import { opsCompareDeviceRange, opsSendToDeviceRange } from "@/ipc/operatingHours";
import type { OperatingHoursWriteResultDto } from "@/ipc/OperatingHoursWriteResultDto";
import { useDateOverrideStore } from "@/stores/dateOverride";
import { leftSince } from "./guards";
import { recordApply } from "./lastApply";
import { mergeWeeklyWithOverrides, planSendRuns } from "./overrideMerge";
import { freshConflict, rangeIds, settleConflict } from "./overrideSlice";
import { messageOf, toDayDtos } from "./rows";
import { selectCanSendToDevices } from "./selectors";
import type { OpsSlice } from "./types";

/** The device range: send to all, compare all, and the batch progress bar. */
export const createBatchSlice: OpsSlice<"sendToAllDevices" | "applyBatchProgress" | "compareAllDevices"> = (
  set,
  get,
) => ({
  sendToAllDevices: async (answer) => {
    if (!selectCanSendToDevices(get())) {
      return;
    }
    const { deviceRangeFrom, deviceRangeTo, storeId, serverDays } = get();
    const days = toDayDtos(serverDays);
    // `SendToAllDevicesAsync` — `BatchTotal = total; BatchDone = 0;` before the write, so the
    // bar starts empty and the `ops://batch-progress` events fill it.
    const total = Math.abs(deviceRangeTo - deviceRangeFrom) + 1;
    const left = leftSince();
    set({
      isBatchInProgress: true,
      batchLabel: "send",
      batchResultMessage: "",
      batchError: "",
      batchDone: 0,
      batchTotal: total,
      batchOffset: 0,
      batchSendResults: [],
    });
    if (!answer) {
      const overrideConflict = await freshConflict("all", rangeIds(deviceRangeFrom, deviceRangeTo));
      if (left()) {
        return;
      }
      if (overrideConflict) {
        set({ isBatchInProgress: false, batchLabel: null, overrideConflict });
        return;
      }
    }
    // Devices that keep their overrides get their own week, so the range goes out in runs of equal weeks.
    const lineView = useDateOverrideStore.getState().snapshot?.lineView ?? [];
    const merged = new Map(
      answer?.choice === "keepOverrides"
        ? answer.conflict.devices.map(({ deviceId }) => [
            deviceId,
            mergeWeeklyWithOverrides(serverDays, lineView.filter((line) => line.deviceId === deviceId)),
          ])
        : [],
    );
    const runs = merged.size > 0 ? planSendRuns(deviceRangeFrom, deviceRangeTo, serverDays, merged) : null;
    const results: OperatingHoursWriteResultDto[] = [];
    const settle = () =>
      answer &&
      settleConflict(
        answer,
        results.filter((result) => result.success).map((result) => result.deviceId),
        serverDays,
      );
    try {
      if (runs) {
        for (const run of runs) {
          set({ batchOffset: results.length });
          results.push(...(await opsSendToDeviceRange(run.from, run.to, toDayDtos(run.days))));
          if (left()) break;
        }
      } else {
        results.push(...(await opsSendToDeviceRange(deviceRangeFrom, deviceRangeTo, days)));
      }
      await settle();
      if (left()) {
        return;
      }
      const okCount = results.filter((result) => result.success).length;
      const at = Date.now();
      const batchSendResults = results.map(({ deviceId, success }) => ({ deviceId, success }));
      set({
        isBatchInProgress: false,
        batchDone: results.length,
        batchResultMessage: `${okCount}/${results.length}`,
        batchSendFinishedAt: at,
        batchSendResults,
      });
      recordApply(storeId, days, at, batchSendResults);
    } catch (error) {
      // An earlier run may have gone out before this one failed.
      await settle();
      if (left()) {
        return;
      }
      set({ isBatchInProgress: false, batchError: messageOf(error) });
    }
    await get().loadCurrentDevice();
  },

  // `payload.progress` is ignored here — `selectBatchProgressValue` recomputes it from
  // `batchDone`/`batchTotal` so there is one formula, not two.
  // A send in several runs reports each run from zero, with the run's own total.
  applyBatchProgress: (payload) =>
    set((state) => ({
      batchDone: state.batchOffset + payload.done,
      batchTotal: Math.max(state.batchTotal, payload.total),
    })),

  compareAllDevices: async () => {
    const { deviceRangeFrom, deviceRangeTo } = get();
    const left = leftSince();
    set({ isBatchInProgress: true, batchLabel: "compare", batchError: "" });
    try {
      const results = await opsCompareDeviceRange(deviceRangeFrom, deviceRangeTo, toDayDtos(get().serverDays));
      if (left()) {
        return;
      }
      set({
        isBatchInProgress: false,
        compareOpen: true,
        compareIsBatch: true,
        compareResults: results,
        compareFinishedAt: Date.now(),
      });
    } catch (error) {
      if (left()) {
        return;
      }
      set({ isBatchInProgress: false, batchError: messageOf(error) });
    }
  },
});
