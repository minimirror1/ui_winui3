/**
 * The dashboard's operating-hours summary (q10-c5-5): what today's schedule says right now in the
 * store's time zone, and the "last applied to devices" record the operating-hours store leaves in
 * localStorage when a device write finishes. Pure functions plus the record's storage — no IPC.
 */

import type { OperatingHoursDayDto } from "@/ipc/OperatingHoursDayDto";
import { OPS_DAY_ORDER, type OpsDayKey } from "@/routes/operating-hours/dayMeta";
import type { ParsedStoreTimeZone } from "./storeRegion";

export type OpsTodayPhase = "open" | "beforeOpen" | "afterClose" | "holiday";

export interface OpsToday {
  phase: OpsTodayPhase;
  openMinutes: number;
  closeMinutes: number;
}

/** The weekday and minute of the day at `now` on the store's clock; the PC's own clock when `zone` is null. */
export function storeClock(zone: ParsedStoreTimeZone | null, now: Date): { day: OpsDayKey; minutes: number } {
  if (zone?.kind === "offset") {
    const shifted = new Date(now.getTime() + zone.minutes * 60_000);
    return {
      day: OPS_DAY_ORDER[(shifted.getUTCDay() + 6) % 7],
      minutes: shifted.getUTCHours() * 60 + shifted.getUTCMinutes(),
    };
  }
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: zone?.id,
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return {
    day: part("weekday").toUpperCase() as OpsDayKey,
    minutes: Number(part("hour")) * 60 + Number(part("minute")),
  };
}

/**
 * Today's row and where `now` falls in it, or null when the schedule has no row for today. Open
 * and close 0 is a closed day (the wire has no closed flag); close is exclusive.
 */
export function opsToday(
  days: readonly OperatingHoursDayDto[],
  zone: ParsedStoreTimeZone | null,
  now: Date,
): OpsToday | null {
  const clock = storeClock(zone, now);
  const row = days.find((day) => day.dayOfWeek === clock.day);
  if (!row) {
    return null;
  }
  const { openMinutes, closeMinutes } = row;
  let phase: OpsTodayPhase;
  if (openMinutes === 0 && closeMinutes === 0) {
    phase = "holiday";
  } else if (clock.minutes < openMinutes) {
    phase = "beforeOpen";
  } else if (clock.minutes < closeMinutes) {
    phase = "open";
  } else {
    phase = "afterClose";
  }
  return { phase, openMinutes, closeMinutes };
}

/**
 * A short hash of a week's rows, Monday first — the same rows give the same value whatever order
 * they came in. The device write and the server schedule are compared through it.
 */
export function scheduleFingerprint(days: readonly OperatingHoursDayDto[]): string {
  const text = OPS_DAY_ORDER.map((key) => {
    const day = days.find((d) => d.dayOfWeek === key);
    return day ? `${key}:${day.openMinutes}-${day.closeMinutes}` : `${key}:-`;
  }).join("|");
  // FNV-1a, 32-bit.
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

/** The last time a schedule was written to devices, and how it went. */
export interface OpsApplyRecord {
  storeId: string;
  /** `Date.now()` when the answer came in. */
  at: number;
  ok: boolean;
  total: number;
  failedIds: number[];
  scheduleFingerprint: string;
}

export const OPS_APPLY_RECORD_KEY = "acc.operatingHours.lastApply";

export function writeApplyRecord(record: OpsApplyRecord): void {
  try {
    localStorage.setItem(OPS_APPLY_RECORD_KEY, JSON.stringify(record));
  } catch {
    // Storage full or unavailable — the summary falls back to "never applied".
  }
}

export function readApplyRecord(): OpsApplyRecord | null {
  try {
    const raw = localStorage.getItem(OPS_APPLY_RECORD_KEY);
    if (!raw) {
      return null;
    }
    const value = JSON.parse(raw) as Partial<OpsApplyRecord>;
    if (
      typeof value.storeId !== "string" ||
      typeof value.at !== "number" ||
      typeof value.ok !== "boolean" ||
      typeof value.total !== "number" ||
      !Array.isArray(value.failedIds) ||
      typeof value.scheduleFingerprint !== "string"
    ) {
      return null;
    }
    return value as OpsApplyRecord;
  } catch {
    return null;
  }
}
