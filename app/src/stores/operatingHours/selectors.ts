import type { OpsDayKey } from "@/routes/operating-hours/dayMeta";
import { isInvalidDay } from "@/routes/operating-hours/diff";
import { computeIsDiff, isEqualTimeDay, savedServerDays } from "./rows";
import type { OperatingHoursState, OpsServerDay } from "./types";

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
  state: Pick<OperatingHoursState, "loadStatus" | "schedule" | "serverDays"> & Partial<Pick<OperatingHoursState, "serverBadTimeFields">>,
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
  state: Pick<OperatingHoursState, "loadStatus" | "schedule" | "serverDays"> & Partial<Pick<OperatingHoursState, "serverBadTimeFields">>,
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

/** Whether an open row has a time field holding text that is not a time (`serverBadTimeFields`). */
export function hasBadTimeField(
  { serverBadTimeFields = [] }: Partial<Pick<OperatingHoursState, "serverBadTimeFields">>,
  day: Pick<OpsServerDay, "dayKey" | "isClosed">,
): boolean {
  return !day.isClosed && (serverBadTimeFields.includes(`${day.dayKey}-open`) || serverBadTimeFields.includes(`${day.dayKey}-close`));
}

/**
 * Whether any row in the editor is an [`isInvalidDay`], or has a time field that is not a time ([`hasBadTimeField`])
 * — it keeps "서버로 전송" off as well as the device sends.
 */
export function selectHasInvalidDays(
  state: Pick<OperatingHoursState, "serverDays"> & Partial<Pick<OperatingHoursState, "serverBadTimeFields">>,
): boolean {
  return state.serverDays.some((day) => isInvalidDay(day) || hasBadTimeField(state, day));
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
