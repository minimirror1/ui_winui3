/**
 * Pure comparisons over one day's hours — shared by the store (device diffs, unsaved edits) and the
 * v2 screen (per-field mismatch marks, the weekly timeline, the invalid-hours note).
 */

import type { OpsDayKey } from "./dayMeta";

/** One day's hours as both panes hold them: minutes since midnight, and the "휴무" flag. */
export interface OpsDayHours {
  openMinutes: number;
  closeMinutes: number;
  isClosed: boolean;
}

/**
 * Which fields of a day differ, in the Rust compare result's `diffFields` tokens — so the
 * `OperatingHours_Compare_DiffField_*` strings apply as they are.
 *
 * A closed-flag mismatch is `["closed"]` alone: the times a closed day keeps behind its switch mean
 * nothing, so comparing them would only add noise. Two closed days never differ.
 */
export type OpsDiffField = "closed" | "open" | "close";

export function deviceDiffFields(server: OpsDayHours, device: OpsDayHours): OpsDiffField[] {
  if (server.isClosed !== device.isClosed) {
    return ["closed"];
  }
  if (server.isClosed) {
    return [];
  }
  const fields: OpsDiffField[] = [];
  if (server.openMinutes !== device.openMinutes) fields.push("open");
  if (server.closeMinutes !== device.closeMinutes) fields.push("close");
  return fields;
}

/**
 * How a device row reads beside the edit column: `"override"` while a date override owns the day — it is meant to
 * differ — else `"diff"` or `"match"`. A device's two counts never share a day.
 */
export type OpsDayKind = "override" | "diff" | "match";

export function opsDayKind(
  day: { dayKey: OpsDayKey; hasData: boolean; isDiff: boolean },
  overrideDays: ReadonlySet<OpsDayKey>,
): OpsDayKind {
  if (overrideDays.has(day.dayKey)) return "override";
  return day.hasData && day.isDiff ? "diff" : "match";
}

/** 23:59 — the latest minute a schedule may name; there is no 24:00. */
export const OPS_LAST_MINUTE = 23 * 60 + 59;

/**
 * An open day whose hours cannot be sent: it must open before it closes, both within 00:00–23:59
 * (`0 <= open < close <= 1439`). That rules out equal times, 24:00 or later, and a day that closes
 * earlier than it opens — hours never run past midnight (`docs/plans/2026-05-19-operating-hours-device-sync.md`).
 * A closed day is never invalid. Blocks "서버로 전송" and the device sends, like the Rust
 * `validate_days` every write path checks; overnight data already on the server still loads and shows.
 */
export function isInvalidDay(day: OpsDayHours): boolean {
  if (day.isClosed) return false;
  return !(day.openMinutes >= 0 && day.openMinutes < day.closeMinutes && day.closeMinutes <= OPS_LAST_MINUTE);
}

/**
 * The stretches of a 0–1440 minute day a schedule covers, as `[start, end)` pairs for the timeline:
 * none for a closed day or one that opens and closes at the same minute, two for an overnight day
 * (open → midnight, midnight → close).
 */
export function daySpans(openMinutes: number, closeMinutes: number, isClosed: boolean): [number, number][] {
  if (isClosed || openMinutes === closeMinutes) {
    return [];
  }
  if (closeMinutes < openMinutes) {
    const spans: [number, number][] = [[openMinutes, 1440]];
    if (closeMinutes > 0) spans.push([0, closeMinutes]);
    return spans;
  }
  return [[openMinutes, closeMinutes]];
}

/**
 * The stretches covered by exactly one of two span lists — where the server's hours and the device's disagree,
 * as sorted, merged `[start, end)` pairs.
 */
export function diffSpans(a: [number, number][], b: [number, number][]): [number, number][] {
  const covers = (spans: [number, number][], minute: number) => spans.some(([start, end]) => start <= minute && minute < end);
  const edges = [...new Set([...a, ...b].flat())].sort((x, y) => x - y);
  const result: [number, number][] = [];
  for (let i = 0; i + 1 < edges.length; i += 1) {
    const [start, end] = [edges[i], edges[i + 1]];
    if (covers(a, start) === covers(b, start)) continue;
    const last = result[result.length - 1];
    if (last && last[1] === start) last[1] = end;
    else result.push([start, end]);
  }
  return result;
}
