import { invoke as invokeQuietly } from "@tauri-apps/api/core";
import { invoke } from "./invoke";

/**
 * 「날짜별 예외」 — dates on which some devices are closed or keep other hours than their weekly
 * schedule. Types and wrappers for `src-tauri/src/commands/date_override/mod.rs`.
 *
 * Nothing here sends anything to a device: an edit changes the list on this PC and wakes the Rust
 * worker, which applies and restores it, reports through {@link DateOverrideSnapshot}
 * (`DATE_OVERRIDE_STATE_EVENT`) and announces what it did by itself through
 * {@link DateOverrideToast} (`DATE_OVERRIDE_TOAST_EVENT`).
 *
 * Hand-written mirrors of `acc_core::date_override` (`model.rs`, `book.rs`) — change the two
 * together. Dates are store-local `"YYYY-MM-DD"`, instants are UTC ISO strings, weeks run Monday to
 * Sunday.
 */

/** One weekday line. `closed` decides; the times then mean nothing. */
export interface LineValue {
  closed: boolean;
  openMinutes: number;
  closeMinutes: number;
}

export type Week = [LineValue, LineValue, LineValue, LineValue, LineValue, LineValue, LineValue];

export type OverrideKind =
  | { type: "closed" }
  | { type: "hours"; openMinutes: number; closeMinutes: number };

export type OverrideScope =
  /** Follows the device list: a device added later is covered too. */
  | { type: "all" }
  | { type: "include"; deviceIds: number[] }
  | { type: "exclude"; deviceIds: number[] };

/** A device a manual weekly send took out of an override. */
export interface ConflictExclusion {
  deviceId: number;
  at: string;
  actor: string;
}

export interface DateOverride {
  id: string;
  title: string;
  kind: OverrideKind;
  /** Both inclusive. */
  dateFrom: string;
  dateTo: string;
  scope: OverrideScope;
  conflictExclusions: ConflictExclusion[];
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
  actor: string;
}

/** What the add/edit dialog submits; `id: null` adds. */
export interface DateOverrideInput {
  id: string | null;
  title: string;
  kind: OverrideKind;
  dateFrom: string;
  dateTo: string;
  scope: OverrideScope;
  enabled: boolean;
}

export type DesiredSource = { type: "baseline" } | { type: "override"; id: string; date: string };

/** The override value last written to a line and not restored yet; it outlives the override. */
export interface AppliedOverride {
  overrideId: string;
  title: string;
  date: string;
  value: LineValue;
}

/** One device × weekday: what it should hold, and what it was last seen to hold. */
export interface DeviceLineView {
  deviceId: number;
  /** `"MON"`..`"SUN"`. */
  day: string;
  /** `null`: the weekly baseline of this line is unknown, so nothing is written. */
  desired: LineValue | null;
  desiredSource: DesiredSource;
  verified: LineValue | null;
  verifiedAt: string | null;
  converged: boolean;
  applied: AppliedOverride | null;
}

export type JobReason =
  | { type: "apply"; overrideIds: string[]; date: string }
  | { type: "restore"; overrideIds: string[]; date: string }
  | { type: "catchup"; overrideIds: string[] }
  | { type: "manualRetry"; overrideIds: string[]; actor: string }
  | { type: "reconcile"; overrideIds: string[] };

export type JobState =
  | "pending"
  | "sending"
  | "sentAwaitingVerify"
  | "verifying"
  | "verified"
  | "retrying"
  | "failed";

/** Step 1 — the SET_OPERATE_TIME answer. */
export interface SetOutcome {
  ok: boolean;
  checksum: number;
  message: string;
  rttMs: number;
  at: string;
}

/** Step 2 — the `MT_SC.TXT` re-read. `matched: null` = the read itself failed. */
export interface ReadbackOutcome {
  ok: boolean;
  matched: boolean | null;
  mismatchDays: string[];
  message: string;
  at: string;
}

/** One device's write; a device never has two. */
export interface DeviceJob {
  deviceId: number;
  target: Week;
  reason: JobReason;
  state: JobState;
  /** 1..3. */
  attempt: number;
  nextAttemptAt: string | null;
  /** 0, 15, 30 or 60. */
  reconcileBackoffMin: number;
  lastSet: SetOutcome | null;
  lastReadback: ReadbackOutcome | null;
  /** 0 = overdue restore, 1 = today, 2 = tomorrow, 3 = the rest. */
  priority: number;
  createdAt: string;
  updatedAt: string;
}

export type BaselineSource = "manualSend" | "mtScCapture" | "serverCache" | "unknown";

/** What a device goes back to when an override ends, line by line. */
export interface DeviceBaseline {
  deviceId: number;
  lines: (LineValue | null)[];
  source: BaselineSource[];
  capturedAt: (string | null)[];
}

/** A device that is not written to because the baseline of `days` is unknown. */
export interface HeldDevice {
  deviceId: number;
  days: string[];
}

export interface DateOverrideSnapshot {
  overrides: DateOverride[];
  jobs: DeviceJob[];
  lineView: DeviceLineView[];
  baselines: DeviceBaseline[];
  held: HeldDevice[];
  /** This PC's devices: the saved list and the ones found on the link. */
  devices: number[];
  /** The store's date as the scheduler counts it — it turns at 00:05, not at midnight. */
  today: string;
  timeZoneId: string;
  lastReconcileAt: string | null;
  nextRecheckAt: string | null;
  /** `false` while background tasks are off: nothing is applied or restored. */
  workerRunning: boolean;
  /** A date-override file that could not be read and was set aside. */
  storageWarning: string | null;
}

export type ToastKind =
  | "startupRestore"
  | "startupApply"
  | "externalMtScWrite"
  | "restoredFromServerCache";

export interface ToastItem {
  overrideId: string;
  title: string;
  date: string;
  day: string;
  /** What the line was set to: the baseline for a restore, the override value for an apply. */
  value: LineValue | null;
  deviceIds: number[];
}

export interface ToastDevice {
  deviceId: number;
  setOk: boolean;
  readOk: boolean;
  state: JobState;
  nextAttemptAt: string | null;
}

/** Counts are devices: `total` of them, `setOk` through step 1, `readOk` through step 2. */
export interface DateOverrideToast {
  kind: ToastKind;
  variant: "success" | "warning" | "error";
  items: ToastItem[];
  devices: ToastDevice[];
  total: number;
  setOk: number;
  readOk: number;
  failed: number;
}

/** Why an edit was refused; nothing changed. `overlap` names the override already there. */
export type DateOverrideEditError =
  | { code: "notFound" | "invalidHours" | "invalidDates" | "noDevices" }
  | { code: "overlap"; title: string }
  | { code: "storage"; message: string };

export interface DateOverrideEditResult {
  id: string | null;
  error: DateOverrideEditError | null;
}

/**
 * What a manual weekly send does to the overrides it meets: keep them and only update the
 * baseline, or overwrite and take the devices out of them.
 */
export type ConflictChoice = "keepOverrides" | "overwriteExclude";

/** One line of `date-override-audit.jsonl`; the remaining fields depend on `event`. */
export interface DateOverrideAuditEntry {
  ts: string;
  local: string;
  /** `"scheduler"`, `"startup"` or `"operator:<user>"`. */
  actor: string;
  event: string;
  device_id?: number;
  override_ids: string[];
  reason?: string;
  [field: string]: unknown;
}

/** No error toast: pages load it by themselves, and `DATE_OVERRIDE_STATE_EVENT` brings the next one. */
export function dateOverrideList(): Promise<DateOverrideSnapshot> {
  return invokeQuietly<DateOverrideSnapshot>("date_override_list");
}

/** The newest 500 entries, newest first. */
export function dateOverrideGetAudit(): Promise<DateOverrideAuditEntry[]> {
  return invoke<DateOverrideAuditEntry[]>("date_override_get_audit");
}

export function dateOverrideUpsert(input: DateOverrideInput): Promise<DateOverrideEditResult> {
  return invoke<DateOverrideEditResult>("date_override_upsert", { input });
}

/** Devices the override reached go back to their weekly baseline. */
export function dateOverrideDelete(id: string): Promise<DateOverrideEditResult> {
  return invoke<DateOverrideEditResult>("date_override_delete", { id });
}

export function dateOverrideSetEnabled(
  id: string,
  enabled: boolean,
): Promise<DateOverrideEditResult> {
  return invoke<DateOverrideEditResult>("date_override_set_enabled", { id, enabled });
}

/** 「다시 포함」 — undoes a {@link ConflictExclusion}. */
export function dateOverrideReincludeDevice(
  id: string,
  deviceId: number,
): Promise<DateOverrideEditResult> {
  return invoke<DateOverrideEditResult>("date_override_reinclude_device", { id, deviceId });
}

/** The devices that were queued again; verified ones never are. */
export function dateOverrideRetryFailed(): Promise<number[]> {
  return invoke<number[]>("date_override_retry_failed");
}

/** `false` when the device has no failed job. */
export function dateOverrideRetryDevice(deviceId: number): Promise<boolean> {
  return invoke<boolean>("date_override_retry_device", { deviceId });
}

/** 「지금 다시 확인」. */
export function dateOverrideReconcileNow(): Promise<void> {
  return invoke<void>("date_override_reconcile_now");
}

/**
 * Records the operator's {@link ConflictChoice} after the weekly send has gone out. Pass only the
 * devices whose send succeeded; `weekly` is the server's week, which becomes their baseline.
 */
export function dateOverrideResolveConflict(
  choice: ConflictChoice,
  deviceIds: number[],
  overrideIds: string[],
  weekly: Week | null,
): Promise<DateOverrideEditResult> {
  return invoke<DateOverrideEditResult>("date_override_resolve_conflict", {
    choice,
    deviceIds,
    overrideIds,
    weekly,
  });
}
