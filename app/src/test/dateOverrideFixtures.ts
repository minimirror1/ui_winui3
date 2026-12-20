import type {
  DateOverride,
  DateOverrideSnapshot,
  DeviceJob,
  DeviceLineView,
  LineValue,
  Week,
} from "@/ipc/dateOverride";
import { addDays, weekdayOf } from "@/routes/operating-hours/dateOverride/dates";
import { kindLine } from "@/routes/operating-hours/dateOverride/text";
import { appliesTo } from "@/routes/operating-hours/dateOverride/model";

/** A Sunday, as in the spec's mockups. */
export const TODAY = "2026-12-20";

export const CLOSED: LineValue = { closed: true, openMinutes: 0, closeMinutes: 0 };
export const open = (openMinutes: number, closeMinutes: number): LineValue => ({
  closed: false,
  openMinutes,
  closeMinutes,
});

/** Every day 10:30–22:00. */
export const WEEK = Array.from({ length: 7 }, () => open(630, 1320)) as Week;

export function makeOverride(overrides: Partial<DateOverride> = {}): DateOverride {
  return {
    id: "xmas",
    title: "크리스마스 임시 휴무",
    kind: { type: "closed" },
    dateFrom: "2026-12-25",
    dateTo: "2026-12-25",
    scope: { type: "all" },
    conflictExclusions: [],
    enabled: true,
    createdAt: "2026-12-01T01:00:00Z",
    updatedAt: "2026-12-01T01:00:00Z",
    actor: "operator:test",
    ...overrides,
  };
}

export function makeJob(overrides: Partial<DeviceJob> = {}): DeviceJob {
  return {
    deviceId: 1,
    target: WEEK,
    reason: { type: "apply", overrideIds: ["xmas"], date: "2026-12-25" },
    state: "verified",
    attempt: 1,
    nextAttemptAt: null,
    reconcileBackoffMin: 0,
    lastSet: null,
    lastReadback: null,
    priority: 3,
    createdAt: "2026-12-19T00:30:00Z",
    updatedAt: "2026-12-19T00:30:00Z",
    ...overrides,
  };
}

/**
 * A worker snapshot: the lines follow from `overrides` the way `desired_lines` in `acc-core` works them out, every
 * device has `WEEK` as its baseline and holds what it should. `unconverged` devices do not yet; `unknown` ones have
 * no baseline.
 */
export function makeSnapshot({
  unconverged = [],
  unknown = [],
  ...overrides
}: Partial<DateOverrideSnapshot> & { unconverged?: number[]; unknown?: number[] } = {}): DateOverrideSnapshot {
  const devices = overrides.devices ?? [1, 2, 3];
  const list = overrides.overrides ?? [];
  const today = overrides.today ?? TODAY;
  const lineView = devices.flatMap((deviceId) =>
    Array.from({ length: 7 }, (_, index): DeviceLineView => {
      const date = addDays(today, index);
      const owner = list.find(
        (found) => found.enabled && found.dateFrom <= date && date <= found.dateTo && appliesTo(found, deviceId),
      );
      const desired = owner ? kindLine(owner.kind) : WEEK[index];
      const converged = !unconverged.includes(deviceId) && !unknown.includes(deviceId);
      return {
        deviceId,
        day: weekdayOf(date),
        desired,
        desiredSource: owner ? { type: "override", id: owner.id, date } : { type: "baseline" },
        verified: converged ? desired : null,
        verifiedAt: converged ? "2026-12-19T00:30:14Z" : null,
        converged,
        applied: null,
      };
    }),
  );
  return {
    overrides: list,
    jobs: [],
    lineView,
    baselines: devices
      .filter((deviceId) => !unknown.includes(deviceId))
      .map((deviceId) => ({
        deviceId,
        lines: [...WEEK],
        source: Array.from({ length: 7 }, () => "manualSend" as const),
        capturedAt: Array.from({ length: 7 }, () => "2026-12-01T00:00:00Z"),
      })),
    held: unknown.map((deviceId) => ({ deviceId, days: [] })),
    devices,
    today,
    timeZoneId: "Asia/Seoul",
    lastReconcileAt: "2026-12-20T01:32:15Z",
    nextRecheckAt: "2026-12-20T01:47:00Z",
    workerRunning: true,
    storageWarning: null,
    ...overrides,
  };
}
