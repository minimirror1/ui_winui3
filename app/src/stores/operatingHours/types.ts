import type { ConflictChoice } from "@/ipc/dateOverride";
import type { OperatingHoursCompareResultDto } from "@/ipc/OperatingHoursCompareResultDto";
import type { OperatingHoursScheduleDto } from "@/ipc/OperatingHoursScheduleDto";
import type { OpsBatchProgressPayload } from "@/ipc/OpsBatchProgressPayload";
import type { OpsDayKey } from "@/routes/operating-hours/dayMeta";
import type { OpsDeviceReadError } from "@/routes/operating-hours/opsErrorKey";
import type { DeviceOverrideConflict } from "./overrideMerge";

/** `OpsHoursDayEditVm` — the server pane's editable row. */
export interface OpsServerDay {
  dayKey: OpsDayKey;
  openMinutes: number;
  closeMinutes: number;
  isClosed: boolean;
}

/** One time field of an editable row — a key of `serverBadTimeFields`. */
export type OpsServerTimeField = `${OpsDayKey}-${"open" | "close"}`;

/** `OpsHoursDayDisplayVm` — the device pane's read-only row. */
export interface OpsDeviceDay {
  dayKey: OpsDayKey;
  openMinutes: number;
  closeMinutes: number;
  isClosed: boolean;
  hasData: boolean;
  isDiff: boolean;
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

/** A weekly send held back because it would meet date overrides; the operator chooses what happens to them. */
export interface OpsOverrideConflict {
  target: "one" | "all";
  /** Every device the send is for. */
  deviceIds: number[];
  /** The ones under a date override; never empty. */
  devices: DeviceOverrideConflict[];
}

export interface OpsConflictAnswer {
  choice: ConflictChoice;
  conflict: OpsOverrideConflict;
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
  /**
   * Row time fields holding text that is not a time (`TimeInput24` reports them). The row keeps its last good
   * value meanwhile, so while an open day has one, every write is held off (`selectHasInvalidDays`).
   */
  serverBadTimeFields: OpsServerTimeField[];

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
  /** Devices the current batch send finished in its earlier range commands (it takes several when overrides are kept). */
  batchOffset: number;
  /** Per-device outcome of the last batch send; emptied when another starts or when it is rejected. */
  batchSendResults: OpsBatchSendResult[];

  /** The send waiting for the conflict dialog's answer. */
  overrideConflict: OpsOverrideConflict | null;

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
  /** Marks a row time field as holding text that is not a time, or no longer — see `serverBadTimeFields`. */
  setServerTimeFieldBad: (field: OpsServerTimeField, bad: boolean) => void;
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
  /** Without an `answer`, a device under a date override is not written: `overrideConflict` asks first. */
  sendToCurrentDevice: (answer?: OpsConflictAnswer) => Promise<void>;
  /** The same for every device in the range. */
  sendToAllDevices: (answer?: OpsConflictAnswer) => Promise<void>;
  /** Opens the conflict dialog when a send-all would meet a date override; `false` when it would not. */
  askSendAllConflict: () => boolean;
  /** Sends nothing. */
  cancelOverrideConflict: () => void;
  /** The held-back send, the way the operator chose. */
  sendWithConflictChoice: (choice: ConflictChoice) => Promise<void>;
  /** Applies an `ops://batch-progress` event — see `selectBatchProgressValue` for the bar value. */
  applyBatchProgress: (payload: OpsBatchProgressPayload) => void;

  compareCurrentDevice: () => Promise<void>;
  compareAllDevices: () => Promise<void>;
  closeCompare: () => void;
  /** Shows the last compare results again; does nothing when there are none. */
  reopenCompare: () => void;

  reset: () => void;
}

/** A slice of the store's actions, built with the whole store's `set`/`get` (zustand slices pattern). */
export type OpsSlice<K extends keyof OperatingHoursState> = (
  set: (
    partial:
      | Partial<OperatingHoursState>
      | ((state: OperatingHoursState) => Partial<OperatingHoursState>),
  ) => void,
  get: () => OperatingHoursState,
) => Pick<OperatingHoursState, K>;
