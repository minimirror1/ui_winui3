import type { DateOverrideSnapshot, DeviceLineView, LineValue, Week } from "@/ipc/dateOverride";
import { OPS_DAY_ORDER, type OpsDayKey } from "@/routes/operating-hours/dayMeta";
import type { OpsServerDay } from "./types";

/** One weekday line a date override owns on a device right now. */
export interface DeviceOverrideLine {
  day: OpsDayKey;
  /** The date the override is for. */
  date: string;
  overrideId: string;
  title: string;
  value: LineValue;
  converged: boolean;
}

/** A device a weekly send would meet date overrides on. */
export interface DeviceOverrideConflict {
  deviceId: number;
  /** Monday first; never empty. */
  lines: DeviceOverrideLine[];
}

/**
 * The lines of `deviceId` a date override owns — applied, being applied, retrying or failed alike, and any override
 * whose date has come within the seven days a device's week covers.
 */
export function deviceOverrideLines(snapshot: DateOverrideSnapshot | null, deviceId: number): DeviceOverrideLine[] {
  if (!snapshot) return [];
  return OPS_DAY_ORDER.flatMap((day): DeviceOverrideLine[] => {
    const line = snapshot.lineView.find((view) => view.deviceId === deviceId && view.day === day);
    if (!line || line.desiredSource.type !== "override" || !line.desired) return [];
    const { id, date } = line.desiredSource;
    const title = snapshot.overrides.find((override) => override.id === id)?.title ?? "";
    return [{ day, date, overrideId: id, title, value: line.desired, converged: line.converged }];
  });
}

/** The devices among `deviceIds` that a weekly send may not simply overwrite. */
export function overrideConflicts(
  snapshot: DateOverrideSnapshot | null,
  deviceIds: readonly number[],
): DeviceOverrideConflict[] {
  return deviceIds
    .map((deviceId) => ({ deviceId, lines: deviceOverrideLines(snapshot, deviceId) }))
    .filter((conflict) => conflict.lines.length > 0);
}

/** The overrides behind `conflicts`, each once. */
export function conflictOverrideIds(conflicts: readonly DeviceOverrideConflict[]): string[] {
  return [...new Set(conflicts.flatMap((conflict) => conflict.lines.map((line) => line.overrideId)))];
}

/**
 * The week to send a device whose overrides stay: the server's, with the lines an override owns at their override
 * value — what `desired_lines` in `acc-core` gives once the server's week is the baseline.
 */
export function mergeWeeklyWithOverrides(
  serverDays: readonly OpsServerDay[],
  deviceLines: readonly Pick<DeviceLineView, "day" | "desired" | "desiredSource">[],
): OpsServerDay[] {
  return serverDays.map((day) => {
    const line = deviceLines.find((view) => view.day === day.dayKey);
    if (line?.desiredSource.type !== "override" || !line.desired) return day;
    const { closed, openMinutes, closeMinutes } = line.desired;
    return closed
      ? { ...day, isClosed: true }
      : { dayKey: day.dayKey, openMinutes, closeMinutes, isClosed: false };
  });
}

/** The editor's rows as the date-override engine's week, Monday first. */
export function toOverrideWeek(serverDays: readonly OpsServerDay[]): Week {
  return OPS_DAY_ORDER.map((key): LineValue => {
    const day = serverDays.find((candidate) => candidate.dayKey === key);
    return !day || day.isClosed
      ? { closed: true, openMinutes: 0, closeMinutes: 0 }
      : { closed: false, openMinutes: day.openMinutes, closeMinutes: day.closeMinutes };
  }) as Week;
}

/** Consecutive device ids that get the same rows — one range command each. */
export interface SendRun {
  from: number;
  to: number;
  days: OpsServerDay[];
}

/**
 * Splits `from..=to` into range sends: devices in `merged` get their own week, the rest the server's. Neighbours
 * with equal weeks share a run.
 */
export function planSendRuns(
  from: number,
  to: number,
  serverDays: OpsServerDay[],
  merged: ReadonlyMap<number, OpsServerDay[]>,
): SendRun[] {
  const weekKey = (days: OpsServerDay[]) => JSON.stringify(toOverrideWeek(days));
  const runs: SendRun[] = [];
  for (let id = Math.min(from, to); id <= Math.max(from, to); id += 1) {
    const days = merged.get(id) ?? serverDays;
    const last = runs[runs.length - 1];
    if (last && weekKey(last.days) === weekKey(days)) last.to = id;
    else runs.push({ from: id, to: id, days });
  }
  return runs;
}
