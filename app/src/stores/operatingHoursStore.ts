import { create } from "zustand";
import { backendGetSettings } from "@/ipc/backend";
import type { OperatingHoursCompareResultDto } from "@/ipc/OperatingHoursCompareResultDto";
import type { OperatingHoursScheduleDto } from "@/ipc/OperatingHoursScheduleDto";
import { getAppSettings } from "@/ipc/settings";
import type { OpsDeviceReadError } from "@/routes/operating-hours/opsErrorKey";
import { createBatchSlice } from "./operatingHours/batchSlice";
import { createDeviceSlice } from "./operatingHours/deviceSlice";
import { leaveStore, leftSince } from "./operatingHours/guards";
import { createOverrideSlice } from "./operatingHours/overrideSlice";
import { defaultServerDays, emptyDeviceDays } from "./operatingHours/rows";
import { createServerSlice } from "./operatingHours/serverSlice";
import type {
  OperatingHoursState,
  OpsBatchLabel,
  OpsBatchSendResult,
  OpsDeviceSendResult,
  OpsDeviceStatusBadge,
  OpsLoadStatus,
  OpsOverrideConflict,
  OpsServerDay,
  OpsServerTimeField,
} from "./operatingHours/types";

// The store is built from slices under `./operatingHours/`; this module composes them and is the
// one import path for consumers — everything it exported before the split is re-exported here.
export type {
  OperatingHoursState,
  OpsBatchLabel,
  OpsBatchSendResult,
  OpsDeviceDay,
  OpsDeviceSendResult,
  OpsDeviceStatusBadge,
  OpsLoadStatus,
  OpsOverrideConflict,
  OpsServerDay,
  OpsServerTimeField,
} from "./operatingHours/types";
export { isEqualTimeDay } from "./operatingHours/rows";
export { OPS_EDIT_HISTORY_LIMIT } from "./operatingHours/serverSlice";
export { leftSince } from "./operatingHours/guards";
export {
  selectBatchProgressValue,
  selectCanSendToDevices,
  hasBadTimeField,
  selectDirtyDayKeys,
  selectHasEqualTimeDays,
  selectHasInvalidDays,
  selectHasUnsavedEdits,
  selectSendBlockedReason,
  selectServerEditLocked,
  type OpsSendBlockedReason,
  type OpsServerEditLock,
} from "./operatingHours/selectors";

const initialState = {
  storeId: "",
  serverDays: defaultServerDays(),
  schedule: null as OperatingHoursScheduleDto | null,
  loadStatus: "idle" as OpsLoadStatus,
  isFromCache: false,
  serverStatusMessage: "",
  serverStatusCode: null as string | null,
  pushing: false,
  serverSavedAt: null as number | null,
  serverEditHistory: [] as OpsServerDay[][],
  serverEditGroup: null as string | null,
  serverBadTimeFields: [] as OpsServerTimeField[],

  deviceRangeFrom: 1,
  deviceRangeTo: 10,
  currentDeviceId: 1,
  deviceDays: emptyDeviceDays(),
  deviceReading: false,
  deviceStatusBadge: "idle" as OpsDeviceStatusBadge,
  deviceStatusMessage: "",
  deviceReadError: null as OpsDeviceReadError | null,
  deviceReadAt: null as number | null,
  deviceSending: false,
  deviceSendMessage: "",
  deviceSendResult: null as OpsDeviceSendResult | null,
  isBatchInProgress: false,
  batchLabel: null as OpsBatchLabel,
  batchResultMessage: "",
  batchSendFinishedAt: null as number | null,
  batchError: "",
  batchDone: 0,
  // `BatchTotal = 1` — the C# field initialiser; keeps BatchProgressValue at 0 rather than
  // undefined before a batch has set a real total.
  batchTotal: 1,
  batchOffset: 0,
  batchSendResults: [] as OpsBatchSendResult[],

  overrideConflict: null as OpsOverrideConflict | null,

  compareOpen: false,
  compareBusy: false,
  compareIsBatch: false,
  compareResults: [] as OperatingHoursCompareResultDto[],
  compareFinishedAt: null as number | null,
};

export const useOperatingHoursStore = create<OperatingHoursState>((set, get) => ({
  ...initialState,
  ...createServerSlice(set, get),
  ...createDeviceSlice(set, get),
  ...createBatchSlice(set, get),
  ...createOverrideSlice(set, get),

  hydrate: async () => {
    const left = leftSince();
    try {
      const [appSettings, backendSettings] = await Promise.all([getAppSettings(), backendGetSettings()]);
      // The page was left meanwhile: its fresh state is not this hydrate's to fill.
      if (left()) return;
      set((state) => {
        let currentDeviceId = state.currentDeviceId;
        if (currentDeviceId < appSettings.scanStartId) currentDeviceId = appSettings.scanStartId;
        if (currentDeviceId > appSettings.scanEndId) currentDeviceId = appSettings.scanEndId;
        return {
          deviceRangeFrom: appSettings.scanStartId,
          deviceRangeTo: appSettings.scanEndId,
          currentDeviceId,
          storeId: backendSettings.storeId,
        };
      });
    } catch {
      // No Tauri runtime (tests, or a page opened before the backend is ready) — keep defaults.
    }
  },

  reset: () => {
    leaveStore();
    set({ ...initialState, serverDays: defaultServerDays(), deviceDays: emptyDeviceDays() });
  },
}));
