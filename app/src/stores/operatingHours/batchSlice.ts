import { opsCompareDeviceRange, opsSendToDeviceRange } from "@/ipc/operatingHours";
import { leftSince } from "./guards";
import { recordApply } from "./lastApply";
import { messageOf, toDayDtos } from "./rows";
import { selectCanSendToDevices } from "./selectors";
import type { OpsSlice } from "./types";

/** The device range: send to all, compare all, and the batch progress bar. */
export const createBatchSlice: OpsSlice<"sendToAllDevices" | "applyBatchProgress" | "compareAllDevices"> = (
  set,
  get,
) => ({
  sendToAllDevices: async () => {
    if (!selectCanSendToDevices(get())) {
      return;
    }
    const { deviceRangeFrom, deviceRangeTo, storeId } = get();
    const days = toDayDtos(get().serverDays);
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
      batchSendResults: [],
    });
    try {
      const results = await opsSendToDeviceRange(deviceRangeFrom, deviceRangeTo, days);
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
      if (left()) {
        return;
      }
      set({ isBatchInProgress: false, batchError: messageOf(error) });
    }
    await get().loadCurrentDevice();
  },

  // `payload.progress` is ignored here — `selectBatchProgressValue` recomputes it from
  // `batchDone`/`batchTotal` so there is one formula, not two.
  applyBatchProgress: (payload) => set({ batchDone: payload.done, batchTotal: payload.total }),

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
