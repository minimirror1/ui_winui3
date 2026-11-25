/**
 * Pure comparisons over one day's hours — shared by the store (device diffs, unsaved edits) and the
 * v2 screen (per-field mismatch marks, the weekly timeline, the overnight note).
 */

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
 * A day that closes earlier than it opens — read as running past midnight. Never blocked: what the
 * firmware makes of it is not known, so the screen only points it out.
 */
export function isOvernightDay(day: OpsDayHours): boolean {
  return !day.isClosed && day.closeMinutes < day.openMinutes;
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
