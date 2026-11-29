import { create } from "zustand";
import { backendGetSettings } from "@/ipc/backend";
import type { OperatingHoursCompareResultDto } from "@/ipc/OperatingHoursCompareResultDto";
import type { OperatingHoursDayDto } from "@/ipc/OperatingHoursDayDto";
import type { OperatingHoursScheduleDto } from "@/ipc/OperatingHoursScheduleDto";
import {
  deviceGetOperatingHours,
  opsCompareDevice,
  opsCompareDeviceRange,
  opsLoadFromServer,
  opsPushToServer,
  opsSendToDevice,
  opsSendToDeviceRange,
} from "@/ipc/operatingHours";
import type { OpsBatchProgressPayload } from "@/ipc/OpsBatchProgressPayload";
import { getAppSettings } from "@/ipc/settings";
import { scheduleFingerprint, writeApplyRecord } from "@/lib/operatingHoursStatus";
import { OPS_DAY_META, type OpsDayKey } from "@/routes/operating-hours/dayMeta";
import { deviceDiffFields, isInvalidDay } from "@/routes/operating-hours/diff";
import {
  classifyDeviceReadFailure,
  type OpsDeviceReadError,
} from "@/routes/operating-hours/opsErrorKey";

/** `OpsHoursDayEditVm` — the server pane's editable row. */
export interface OpsServerDay {
  dayKey: OpsDayKey;
  openMinutes: number;
  closeMinutes: number;
  isClosed: boolean;
}

/** `OpsHoursDayDisplayVm` — the device pane's read-only row. */
export interface OpsDeviceDay {
  dayKey: OpsDayKey;
  openMinutes: number;
  closeMinutes: number;
  isClosed: boolean;
  hasData: boolean;
  isDiff: boolean;
}

/** The server pane's default display when a day is missing or closed (`09:00`–`22:00`). */
const DEFAULT_OPEN_MINUTES = 540;
const DEFAULT_CLOSE_MINUTES = 1320;

function defaultServerDays(): OpsServerDay[] {
  return OPS_DAY_META.map((meta) => ({
    dayKey: meta.key,
    openMinutes: DEFAULT_OPEN_MINUTES,
    closeMinutes: DEFAULT_CLOSE_MINUTES,
    isClosed: false,
  }));
}

function emptyDeviceDays(): OpsDeviceDay[] {
  return OPS_DAY_META.map((meta) => ({
    dayKey: meta.key,
    openMinutes: 0,
    closeMinutes: 0,
    isClosed: false,
    hasData: false,
    isDiff: false,
  }));
}

/** `ApplyScheduleToServerDays` — missing/closed days keep the 09:00–22:00 display default. */
function applyScheduleToServerDays(days: OperatingHoursDayDto[]): OpsServerDay[] {
  const byKey = new Map(days.map((day) => [day.dayOfWeek, day]));
  return OPS_DAY_META.map((meta) => {
    const day = byKey.get(meta.key);
    const isClosed = day ? day.openMinutes === 0 && day.closeMinutes === 0 : false;
    return {
      dayKey: meta.key,
      openMinutes: day && !isClosed ? day.openMinutes : DEFAULT_OPEN_MINUTES,
      closeMinutes: day && !isClosed ? day.closeMinutes : DEFAULT_CLOSE_MINUTES,
      isClosed,
    };
  });
}

function toDayDtos(days: OpsServerDay[]): OperatingHoursDayDto[] {
  return days.map((day) => ({
    dayOfWeek: day.dayKey,
    openMinutes: day.isClosed ? 0 : day.openMinutes,
    closeMinutes: day.isClosed ? 0 : day.closeMinutes,
  }));
}

/**
 * A day that is not marked closed but opens and closes at the same minute.
 *
 * The wire has no closed flag — open 0 and close 0 *is* "closed" — so a row of 00:00–00:00 would be
 * written, to a device and to the server, as a closed day while the screen shows an open one, and
 * an equal non-zero pair (09:00–09:00) has no meaning the protocol defines. The "휴무" switch is the
 * only way to close a day, so such a row is invalid until a time changes or that switch goes on; it
 * is never turned into a closed day behind the operator's back. It is one kind of [`isInvalidDay`],
 * named apart because its fix (the "휴무" switch) is its own message.
 */
export function isEqualTimeDay(
  day: Pick<OpsServerDay, "isClosed" | "openMinutes" | "closeMinutes">,
): boolean {
  return !day.isClosed && day.openMinutes === day.closeMinutes;
}

/** `ComputeIsDiff` — minute-based, closed-flag mismatch always counts (see `deviceDiffFields`). */
function computeIsDiff(
  server: OpsServerDay,
  device: { openMinutes: number; closeMinutes: number; isClosed: boolean },
): boolean {
  return deviceDiffFields(server, device).length > 0;
}

/** The rows "undo" can step back through; older steps fall off past this many. */
export const OPS_EDIT_HISTORY_LIMIT = 50;

/** The schedule last loaded or saved, as rows — the initial 09:00–22:00 rows before any succeeded. */
function savedServerDays(state: Pick<OperatingHoursState, "schedule">): OpsServerDay[] {
  return state.schedule ? applyScheduleToServerDays(state.schedule.days) : defaultServerDays();
}

function sameServerDays(a: OpsServerDay[], b: OpsServerDay[]): boolean {
  return a.every(
    (day, i) =>
      day.dayKey === b[i].dayKey &&
      day.openMinutes === b[i].openMinutes &&
      day.closeMinutes === b[i].closeMinutes &&
      day.isClosed === b[i].isClosed,
  );
}

/**
 * The state change for an edit that replaces `serverDays` with `next`: the rows before it go on the
 * undo history unless `group` matches the edit just before (a time input fires once per segment it
 * changes, and those keystrokes are one edit to the operator). An edit that changes nothing is no step.
 */
function recordServerEdit(
  state: Pick<OperatingHoursState, "serverDays" | "serverEditHistory" | "serverEditGroup">,
  next: OpsServerDay[],
  group: string | null,
): Partial<OperatingHoursState> {
  if (sameServerDays(state.serverDays, next)) {
    return {};
  }
  const coalesce = group !== null && group === state.serverEditGroup && state.serverEditHistory.length > 0;
  return {
    serverDays: next,
    serverEditGroup: group,
    serverEditHistory: coalesce
      ? state.serverEditHistory
      : [...state.serverEditHistory, state.serverDays].slice(-OPS_EDIT_HISTORY_LIMIT),
  };
}

/** What a load or save that replaced the rows does to the undo history: there is nothing to undo into. */
const clearedEditHistory = { serverEditHistory: [] as OpsServerDay[][], serverEditGroup: null as string | null };

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export type OpsLoadStatus = "idle" | "loading" | "loaded" | "error";
export type OpsDeviceStatusBadge = "idle" | "ok" | "diff" | "err";
export type OpsBatchLabel = "send" | "compare" | null;

/** One device's outcome in the last batch send — what `ops_send_to_device_range` answered for it. */
export interface OpsBatchSendResult {
  deviceId: number;
  success: boolean;
}

/** The outcome of the last "send to this device", with the device it went to. */
export interface OpsDeviceSendResult {
  deviceId: number;
  success: boolean;
  /** The backend's own words — `deviceSendMessage` holds the same text. */
  message: string;
  /** When the answer came in (`Date.now()`) — the result line's time stamp. */
  at: number;
}

/**
 * Numbers every `loadCurrentDevice` call, and moves on whenever the pane lets go of the device it
 * was reading — a device change, a page reset. An answer whose number is no longer the latest
 * belongs to a read the pane has already left behind and is dropped, so one device's schedule is
 * never shown under another's ID. Kept out of the state: nothing renders it, and `reset()` must
 * not rewind it or an old answer could match a new read's number.
 */
let deviceReadSeq = 0;

/**
 * Moves on with every `reset()` — the page unmounting — and never goes back. An async action takes
 * its value when it starts and checks it after each await: once it has moved, the page that started
 * the action is gone, so the answer is dropped without a `set()` and without the read-back of the
 * current device that a send normally ends with — no device traffic after the operator has left.
 * Kept out of the state for the same reason as `deviceReadSeq`. `applyBatchProgress` has no check:
 * it is driven by `ops://batch-progress` events, not by an await, and the page stops listening
 * when it unmounts. A batch the backend is still running when the page is opened again does reach
 * the new page's listener and moves `batchDone`/`batchTotal`, but nothing shows them then:
 * `isBatchInProgress` stays `false` in the fresh state.
 */
let storeEpoch = 0;

/** A check for the action that calls it: whether `reset()` has run since then (see `storeEpoch`). */
function leftSince(): () => boolean {
  const epoch = storeEpoch;
  return () => epoch !== storeEpoch;
}

/**
 * Numbers every `loadFromServer` call: only the latest one started may write its answer, so an
 * older, slower load cannot land over a newer one. Never rewound, like `deviceReadSeq`.
 */
let serverLoadSeq = 0;

/**
 * What the pane holds about a device — rows, badge, read status, timestamp — once another device
 * is selected: none of it is about the new one, and a read of the previous one still in flight
 * must not fill it in. Moves `deviceReadSeq` on, which is what drops that read.
 */
function forgetDeviceRead() {
  deviceReadSeq += 1;
  return {
    deviceReading: false,
    deviceDays: emptyDeviceDays(),
    deviceStatusBadge: "idle" as OpsDeviceStatusBadge,
    deviceStatusMessage: "",
    deviceReadError: null as OpsDeviceReadError | null,
    deviceReadAt: null as number | null,
  };
}

/**
 * Leaves the dashboard's "last applied to devices" record (`lib/operatingHoursStatus.ts`) once a
 * device write has answered. Called only after the epoch check, so a write the page has already
 * left behind records nothing. A batch whose IPC call was rejected has no tally and records nothing.
 */
function recordApply(storeId: string, days: OperatingHoursDayDto[], at: number, results: OpsBatchSendResult[]) {
  const failedIds = results.filter((result) => !result.success).map((result) => result.deviceId);
  writeApplyRecord({
    storeId,
    at,
    ok: results.length > 0 && failedIds.length === 0,
    total: results.length,
    failedIds,
    scheduleFingerprint: scheduleFingerprint(days),
  });
}

export interface OperatingHoursState {
  // server pane
  storeId: string;
  serverDays: OpsServerDay[];
  schedule: OperatingHoursScheduleDto | null;
  loadStatus: OpsLoadStatus;
  isFromCache: boolean;
  serverStatusMessage: string;
  serverStatusCode: string | null;
  pushing: boolean;
  /** When the last save to the server succeeded (`Date.now()`); `null` once a load starts or a save fails. */
  serverSavedAt: number | null;
  /** The rows before each edit, oldest first — what `undoServerEdit` steps back through. */
  serverEditHistory: OpsServerDay[][];
  /** Internal: which single-row time edit made the last history step, so its keystrokes stay one step. */
  serverEditGroup: string | null;

  // device pane
  deviceRangeFrom: number;
  deviceRangeTo: number;
  currentDeviceId: number;
  deviceDays: OpsDeviceDay[];
  deviceReading: boolean;
  deviceStatusBadge: OpsDeviceStatusBadge;
  deviceStatusMessage: string;
  /**
   * Why the last read of `currentDeviceId` left no schedule on screen; `null` when it left one, and
   * before any read. The badge is `"err"` whenever this is set — it says which kind of `"err"`.
   */
  deviceReadError: OpsDeviceReadError | null;
  /** When the last read of `currentDeviceId` finished (`Date.now()`), answered or not; `null` until one has. */
  deviceReadAt: number | null;
  deviceSending: boolean;
  deviceSendMessage: string;
  deviceSendResult: OpsDeviceSendResult | null;
  isBatchInProgress: boolean;
  batchLabel: OpsBatchLabel;
  batchResultMessage: string;
  /** When the last batch send's tally came in (`Date.now()`); `null` until one has. */
  batchSendFinishedAt: number | null;
  /** Why the last batch (`batchLabel`) failed outright — its IPC call rejected, so there is no tally. */
  batchError: string;
  /** `BatchDone` — devices written so far in the current batch send. */
  batchDone: number;
  /** `BatchTotal` — devices targeted by the current batch send. */
  batchTotal: number;
  /** Per-device outcome of the last batch send; emptied when another starts or when it is rejected. */
  batchSendResults: OpsBatchSendResult[];

  // compare
  compareOpen: boolean;
  compareBusy: boolean;
  compareIsBatch: boolean;
  compareResults: OperatingHoursCompareResultDto[];
  /** When the compare-all results in `compareResults` came in; `null` while those are not compare-all results. */
  compareFinishedAt: number | null;

  hydrate: () => Promise<void>;
  loadFromServer: () => Promise<void>;
  pushToServer: () => Promise<void>;
  setServerDay: (dayKey: OpsDayKey, patch: Partial<Omit<OpsServerDay, "dayKey">>) => void;
  /**
   * The same edit on several days at once — what "enter a time, then pick the days" applies. Days
   * not listed are left as they are. Like `setServerDay` it edits the on-screen rows only: nothing
   * is saved to the server or written to a device, and `loadStatus` (so `selectCanSendToDevices`)
   * does not move.
   */
  setServerDays: (dayKeys: readonly OpsDayKey[], patch: Partial<Omit<OpsServerDay, "dayKey">>) => void;
  /** `RefreshDeviceDiffs` — re-evaluate already-loaded device rows against the server days. */
  refreshDeviceDiffs: () => void;
  /** Steps the rows back one edit. Ignored while the rows are locked or there is nothing to undo. */
  undoServerEdit: () => void;
  /** Puts every row back to the schedule last loaded or saved (one undoable step). Ignored while locked. */
  discardServerEdits: () => void;
  /** Puts one row back to the schedule last loaded or saved (one undoable step). Ignored while locked. */
  revertServerDay: (dayKey: OpsDayKey) => void;

  setDeviceRange: (from: number, to: number) => void;
  setCurrentDeviceId: (deviceId: number) => void;
  navigatePrevDevice: () => void;
  navigateNextDevice: () => void;
  loadCurrentDevice: () => Promise<void>;
  sendToCurrentDevice: () => Promise<void>;
  sendToAllDevices: () => Promise<void>;
  /** Applies an `ops://batch-progress` event — see `selectBatchProgressValue` for the bar value. */
  applyBatchProgress: (payload: OpsBatchProgressPayload) => void;

  compareCurrentDevice: () => Promise<void>;
  compareAllDevices: () => Promise<void>;
  closeCompare: () => void;
  /** Shows the last compare results again; does nothing when there are none. */
  reopenCompare: () => void;

  reset: () => void;
}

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
  batchSendResults: [] as OpsBatchSendResult[],

  compareOpen: false,
  compareBusy: false,
  compareIsBatch: false,
  compareResults: [] as OperatingHoursCompareResultDto[],
  compareFinishedAt: null as number | null,
};

export const useOperatingHoursStore = create<OperatingHoursState>((set, get) => ({
  ...initialState,

  hydrate: async () => {
    try {
      const [appSettings, backendSettings] = await Promise.all([getAppSettings(), backendGetSettings()]);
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

  loadFromServer: async () => {
    const left = leftSince();
    const loadSeq = (serverLoadSeq += 1);
    const isStale = () => left() || loadSeq !== serverLoadSeq;
    set({ loadStatus: "loading", serverSavedAt: null });
    try {
      const result = await opsLoadFromServer();
      if (isStale()) {
        return;
      }
      if (!result.success || !result.schedule) {
        set({ loadStatus: "error", serverStatusMessage: result.message, serverStatusCode: result.code ?? null });
        return;
      }
      set({
        loadStatus: "loaded",
        isFromCache: result.fromCache,
        serverStatusMessage: result.message,
        serverStatusCode: result.code ?? null,
        serverDays: applyScheduleToServerDays(result.schedule.days),
        schedule: result.schedule,
        storeId: result.schedule.storeId,
        ...clearedEditHistory,
      });
      get().refreshDeviceDiffs();
    } catch (error) {
      if (isStale()) {
        return;
      }
      set({ loadStatus: "error", serverStatusMessage: messageOf(error), serverStatusCode: null });
    }
  },

  pushToServer: async () => {
    // The same line as the disabled "서버로 전송" button: a row that opens and closes at the same
    // minute would be saved as a closed day, not the one the screen shows, and overnight or
    // out-of-range hours are refused (`isInvalidDay`).
    if (selectHasInvalidDays(get())) {
      return;
    }
    const left = leftSince();
    set({ pushing: true });
    try {
      const result = await opsPushToServer(toDayDtos(get().serverDays));
      if (left()) {
        return;
      }
      if (!result.success || !result.schedule) {
        set({
          pushing: false,
          serverSavedAt: null,
          loadStatus: "error",
          serverStatusMessage: result.message,
          serverStatusCode: result.code ?? null,
        });
        return;
      }
      set({
        pushing: false,
        serverSavedAt: Date.now(),
        loadStatus: "loaded",
        isFromCache: result.fromCache,
        serverStatusMessage: result.message,
        serverStatusCode: result.code ?? null,
        serverDays: applyScheduleToServerDays(result.schedule.days),
        schedule: result.schedule,
        storeId: result.schedule.storeId,
        ...clearedEditHistory,
      });
      get().refreshDeviceDiffs();
    } catch (error) {
      if (left()) {
        return;
      }
      set({ pushing: false, serverSavedAt: null, loadStatus: "error", serverStatusMessage: messageOf(error), serverStatusCode: null });
    }
  },

  // Every edit re-judges the device rows: they are compared with what a send would write now, not
  // with the last load (WinUI only refreshed on load/save — an intended difference).
  setServerDay: (dayKey, patch) => {
    // Only time edits group: a switch flip is one deliberate step, and two flips grouped would undo to
    // where the rows already are.
    const group = "isClosed" in patch ? null : `${dayKey}:${Object.keys(patch).sort().join(",")}`;
    set((state) =>
      recordServerEdit(
        state,
        state.serverDays.map((day) => (day.dayKey === dayKey ? { ...day, ...patch } : day)),
        group,
      ),
    );
    get().refreshDeviceDiffs();
  },

  setServerDays: (dayKeys, patch) => {
    // Each apply is its own step, even with the same days and fields as the one before.
    set((state) =>
      recordServerEdit(
        state,
        state.serverDays.map((day) => (dayKeys.includes(day.dayKey) ? { ...day, ...patch } : day)),
        null,
      ),
    );
    get().refreshDeviceDiffs();
  },

  undoServerEdit: () => {
    const state = get();
    if (selectServerEditLocked(state) !== null || state.serverEditHistory.length === 0) {
      return;
    }
    set({
      serverDays: state.serverEditHistory[state.serverEditHistory.length - 1],
      serverEditHistory: state.serverEditHistory.slice(0, -1),
      serverEditGroup: null,
    });
    get().refreshDeviceDiffs();
  },

  discardServerEdits: () => {
    if (selectServerEditLocked(get()) !== null) {
      return;
    }
    set((state) => recordServerEdit(state, savedServerDays(state), null));
    get().refreshDeviceDiffs();
  },

  revertServerDay: (dayKey) => {
    if (selectServerEditLocked(get()) !== null) {
      return;
    }
    set((state) => {
      const saved = savedServerDays(state).find((day) => day.dayKey === dayKey);
      if (!saved) {
        return {};
      }
      return recordServerEdit(
        state,
        state.serverDays.map((day) => (day.dayKey === dayKey ? saved : day)),
        null,
      );
    });
    get().refreshDeviceDiffs();
  },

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
   * GET_OPERATE_TIME for the selected device — a read, never a write; what the "Re-read device"
   * button and the read-back after a send both run.
   */
  loadCurrentDevice: async () => {
    const deviceId = get().currentDeviceId;
    const readSeq = (deviceReadSeq += 1);
    set({ deviceReading: true });
    // An answer is old news once the pane has moved on (see `deviceReadSeq`). A selection that
    // moved with no one noticing — a direct state write — is caught by the ID check instead; no
    // newer read exists to end `deviceReading` then, so dropping the answer ends it.
    const isStale = () => {
      if (readSeq !== deviceReadSeq) {
        return true;
      }
      if (get().currentDeviceId === deviceId) {
        return false;
      }
      set(forgetDeviceRead());
      return true;
    };
    try {
      const result = await deviceGetOperatingHours(deviceId);
      if (isStale()) {
        return;
      }
      if (!result.success || !result.schedule) {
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

      const byKey = new Map(result.schedule.days.map((day) => [day.dayOfWeek, day]));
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

  sendToCurrentDevice: async () => {
    // The same gate as the disabled buttons: with no loaded schedule there is nothing to send but
    // the initial 09:00–22:00 rows, and a row with equal open and close times would go out as a
    // closed day — so a call that gets past the UI still reaches no device.
    if (!selectCanSendToDevices(get())) {
      return;
    }
    const deviceId = get().currentDeviceId;
    const { storeId } = get();
    const days = toDayDtos(get().serverDays);
    const left = leftSince();
    set({ deviceSending: true });
    try {
      const result = await opsSendToDevice(deviceId, days);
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

  compareCurrentDevice: async () => {
    const left = leftSince();
    set({ compareBusy: true });
    try {
      const result = await opsCompareDevice(get().currentDeviceId, toDayDtos(get().serverDays));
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
            deviceId: get().currentDeviceId,
            status: "error",
            days: [],
            message: messageOf(error),
          },
        ],
      });
    }
  },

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

  closeCompare: () => set({ compareOpen: false }),

  reopenCompare: () => {
    if (get().compareResults.length > 0) {
      set({ compareOpen: true });
    }
  },

  reset: () => {
    storeEpoch += 1;
    deviceReadSeq += 1;
    set({ ...initialState, serverDays: defaultServerDays(), deviceDays: emptyDeviceDays() });
  },
}));

/**
 * Whether the schedule in the editor may be written to a device.
 *
 * Only while the last server round trip — a load, or the save that re-loads — succeeded and left a
 * schedule: from the server, or from the cache, which the backend reports as a success only when it
 * holds all seven days. The initial 09:00–22:00 rows, anything on screen after a failed load, and a
 * load still in flight never qualify, so a default or half-known schedule cannot reach a device.
 *
 * **After a failed reload this is `false`, on purpose.** The previously loaded rows stay on screen
 * (the operator keeps their edits and can see what was there) but are not sendable: the last
 * contact with the server failed, so the screen can no longer be vouched for. They become
 * sendable again once a load succeeds — "서버에서 불러오기" is the retry. A failed save leaves the
 * same state. Edits made while loaded stay sendable — they change `serverDays`, not `loadStatus` —
 * unless one leaves a day opening and closing at the same minute ([`isEqualTimeDay`]): that row
 * would reach the device as a closed day, so nothing is sent until it is fixed or marked closed.
 * Any other [`isInvalidDay`] (overnight, 24:00 or later) holds the sends off the same way — also
 * when it came from the server like that.
 */
export function selectCanSendToDevices(
  state: Pick<OperatingHoursState, "loadStatus" | "schedule" | "serverDays">,
): boolean {
  return selectSendBlockedReason(state) === null;
}

/** What holds the device send buttons off — see [`selectSendBlockedReason`]. */
export type OpsSendBlockedReason = "notLoaded" | "loadFailed" | "equalTimes" | "invalidTimes";

/**
 * Why [`selectCanSendToDevices`] is `false` — the one reason the note under the send buttons gives —
 * or `null` while the rows may be sent. A load that has not succeeded is named first: it is what
 * "서버에서 불러오기" fixes, and a successful load replaces the rows anyway.
 */
export function selectSendBlockedReason(
  state: Pick<OperatingHoursState, "loadStatus" | "schedule" | "serverDays">,
): OpsSendBlockedReason | null {
  if (state.loadStatus !== "loaded" || state.schedule === null) {
    return state.loadStatus === "error" ? "loadFailed" : "notLoaded";
  }
  if (selectHasEqualTimeDays(state)) {
    return "equalTimes";
  }
  return selectHasInvalidDays(state) ? "invalidTimes" : null;
}

/** Whether any row in the editor is an [`isEqualTimeDay`] — the most specific reason [`selectSendBlockedReason`] gives. */
export function selectHasEqualTimeDays(state: Pick<OperatingHoursState, "serverDays">): boolean {
  return state.serverDays.some(isEqualTimeDay);
}

/** Whether any row in the editor is an [`isInvalidDay`] — it keeps "서버로 전송" off as well as the device sends. */
export function selectHasInvalidDays(state: Pick<OperatingHoursState, "serverDays">): boolean {
  return state.serverDays.some(isInvalidDay);
}

/** What holds the server rows still — see [`selectServerEditLocked`]. */
export type OpsServerEditLock = "loading" | "pushing";

/**
 * Whether a server round trip is in flight that replaces `serverDays` wholesale when it lands —
 * `loadFromServer` with the schedule it fetched, `pushToServer` with the one the server saved. An
 * edit made meanwhile is overwritten without a word, so the row editors and the weekday apply
 * button stay off until it ends. `null` while the rows may be edited; a load started during a push
 * reads as `"loading"`.
 */
export function selectServerEditLocked(
  state: Pick<OperatingHoursState, "loadStatus" | "pushing">,
): OpsServerEditLock | null {
  if (state.loadStatus === "loading") {
    return "loading";
  }
  return state.pushing ? "pushing" : null;
}

/**
 * Whether the rows on screen differ from the schedule last loaded from, or saved to, the server —
 * the edits that leaving the page throws away, because the page unmounts and `reset()`s this store.
 *
 * Rows are compared the way the device pane compares a device (`computeIsDiff`): a closed-switch
 * mismatch counts, the times a closed day keeps behind its switch do not. With no schedule yet
 * (nothing loaded, or the first load failed) the baseline is the initial 09:00–22:00 rows, so a page
 * that was only opened is clean, and after a failed reload the last loaded schedule stays the
 * baseline, like the rows themselves.
 */
export function selectHasUnsavedEdits(
  state: Pick<OperatingHoursState, "serverDays" | "schedule">,
): boolean {
  return selectDirtyDayKeys(state).length > 0;
}

/**
 * The days, Monday first, whose row differs from the schedule last loaded or saved — by the rule
 * [`selectHasUnsavedEdits`] describes. Returns a new array on every call: subscribe with
 * `useShallow`, or the component re-renders forever.
 */
export function selectDirtyDayKeys(state: Pick<OperatingHoursState, "serverDays" | "schedule">): OpsDayKey[] {
  const saved = savedServerDays(state);
  return state.serverDays
    .filter((day) => {
      const savedDay = saved.find((candidate) => candidate.dayKey === day.dayKey);
      return savedDay === undefined || computeIsDiff(day, savedDay);
    })
    .map((day) => day.dayKey);
}

/** `BatchProgressValue` — `BatchTotal > 0 ? BatchDone / BatchTotal * 100 : 0`. */
export function selectBatchProgressValue(
  state: Pick<OperatingHoursState, "batchDone" | "batchTotal">,
): number {
  return state.batchTotal > 0 ? (state.batchDone / state.batchTotal) * 100 : 0;
}
