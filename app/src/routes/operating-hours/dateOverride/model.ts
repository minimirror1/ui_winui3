import type {
  DateOverride,
  DateOverrideInput,
  DateOverrideSnapshot,
  DeviceJob,
  LineValue,
  OverrideKind,
  OverrideScope,
} from "@/ipc/dateOverride";
import { DEVICE_ID_MAX, DEVICE_ID_MIN } from "@/lib/deviceId";
import type { StatusTone } from "./StatusChip";
import { OPS_DAY_ORDER, type OpsDayKey } from "../dayMeta";
import { addDays, datesIn, weekdayOf } from "./dates";

/** `MAX_ATTEMPTS` in `acc-core`: one send and two automatic retries. */
export const MAX_ATTEMPTS = 3;
export const AUTO_RETRIES = MAX_ATTEMPTS - 1;
/** The first re-check after a pass; failed devices back off to 30 and 60 minutes. */
export const RECHECK_INTERVAL_MIN = 15;
/** A date's line is written from this many days before it, when the weekday last passed. */
export const WINDOW_DAYS = 6;

export type DevicePhase = "verified" | "waiting" | "verifying" | "retrying" | "failed" | "held";

export interface OverrideDeviceView {
  deviceId: number;
  phase: DevicePhase;
  /** The device is on its way back to the weekly baseline rather than to the override. */
  restoring: boolean;
  /** Its job, unless that one is done and was about something else. */
  job: DeviceJob | null;
  verifiedAt: string | null;
}

export type OverridePhase =
  | "disabled"
  | "planned"
  | "noTargets"
  | "held"
  | "verifying"
  | "retrying"
  | "verified"
  | "partial"
  | "failed"
  | "restoring"
  | "restoreFailed"
  | "restored";

export interface OverrideView {
  override: DateOverride;
  past: boolean;
  /** Some of its dates are within the seven days the devices hold, and it is on. */
  active: boolean;
  phase: OverridePhase;
  /** This PC's devices it applies to. */
  targets: number[];
  /** This PC's devices its scope leaves out. */
  excluded: number[];
  /** One per target (or per device still to be restored) while something is written; empty before that. */
  devices: OverrideDeviceView[];
  counts: Record<DevicePhase, number>;
  /** Targets last seen to hold, on this override's weekdays, what they should hold now. */
  confirmed: number;
  /** Its dates already on every target device, or past. */
  writtenDates: number;
  totalDates: number;
}

export function scopeIncludes(scope: OverrideScope, deviceId: number): boolean {
  switch (scope.type) {
    case "all":
      return true;
    case "include":
      return scope.deviceIds.includes(deviceId);
    case "exclude":
      return !scope.deviceIds.includes(deviceId);
  }
}

type ScopedOverride = Pick<DateOverride, "scope" | "conflictExclusions">;

export function appliesTo(override: ScopedOverride, deviceId: number): boolean {
  return (
    scopeIncludes(override.scope, deviceId) &&
    !override.conflictExclusions.some((exclusion) => exclusion.deviceId === deviceId)
  );
}

function jobPhase(job: DeviceJob | null): DevicePhase {
  switch (job?.state) {
    case "sending":
    case "sentAwaitingVerify":
    case "verifying":
      return "verifying";
    case "retrying":
      return "retrying";
    case "failed":
      return "failed";
    default:
      // Nothing queued yet, queued, or finished for an earlier target.
      return "waiting";
  }
}

function deviceView(
  snapshot: DateOverrideSnapshot,
  id: string,
  deviceId: number,
  restoring: boolean,
): OverrideDeviceView {
  const lines = snapshot.lineView.filter(
    (line) =>
      line.deviceId === deviceId &&
      (restoring
        ? line.applied?.overrideId === id
        : line.desiredSource.type === "override" && line.desiredSource.id === id),
  );
  // A device has one write at most, so until it holds this override's lines its job is the one in their way.
  const job = snapshot.jobs.find((found) => found.deviceId === deviceId) ?? null;
  const verifiedAt = lines[0]?.verifiedAt ?? null;
  if (snapshot.held.some((held) => held.deviceId === deviceId)) {
    return { deviceId, phase: "held", restoring, job: null, verifiedAt };
  }
  if (!restoring && lines.every((line) => line.converged)) {
    return { deviceId, phase: "verified", restoring, job: job?.reason.overrideIds.includes(id) ? job : null, verifiedAt };
  }
  return { deviceId, phase: jobPhase(job), restoring, job, verifiedAt };
}

const NO_COUNTS: Record<DevicePhase, number> = {
  verified: 0,
  waiting: 0,
  verifying: 0,
  retrying: 0,
  failed: 0,
  held: 0,
};

function activePhase(counts: Record<DevicePhase, number>, total: number): OverridePhase {
  if (total === 0) return "noTargets";
  if (counts.failed === total) return "failed";
  if (counts.failed > 0) return "partial";
  if (counts.retrying > 0) return "retrying";
  if (counts.waiting + counts.verifying > 0) return "verifying";
  if (counts.held === total) return "held";
  return "verified";
}

/** One override as the list shows it, worked out from the worker's snapshot alone. */
export function overrideView(snapshot: DateOverrideSnapshot, override: DateOverride): OverrideView {
  const { id, dateFrom, dateTo } = override;
  const past = dateTo < snapshot.today;
  const windowEnd = addDays(snapshot.today, WINDOW_DAYS);
  const active = override.enabled && !past && dateFrom <= windowEnd;
  const targets = snapshot.devices.filter((deviceId) => appliesTo(override, deviceId));
  const excluded = snapshot.devices.filter((deviceId) => !scopeIncludes(override.scope, deviceId));
  // Devices that still hold a value of this override although nothing asks for it there any more.
  const owing = [
    ...new Set(
      snapshot.lineView
        .filter(
          (line) =>
            line.applied?.overrideId === id &&
            !(line.desiredSource.type === "override" && line.desiredSource.id === id),
        )
        .map((line) => line.deviceId),
    ),
  ];

  let devices: OverrideDeviceView[] = [];
  let phase: OverridePhase;
  if (active) {
    devices = targets.map((deviceId) => deviceView(snapshot, id, deviceId, false));
  } else if (owing.length > 0) {
    devices = (past ? targets : owing).map((deviceId) =>
      owing.includes(deviceId)
        ? deviceView(snapshot, id, deviceId, true)
        : { deviceId, phase: "verified", restoring: true, job: null, verifiedAt: null },
    );
  }
  const counts = { ...NO_COUNTS };
  for (const device of devices) counts[device.phase] += 1;

  if (active) phase = activePhase(counts, targets.length);
  else if (owing.length > 0) phase = counts.failed > 0 ? "restoreFailed" : "restoring";
  else if (past) phase = "restored";
  else phase = override.enabled ? "planned" : "disabled";

  const dates = datesIn(dateFrom, dateTo);
  const writtenDates = dates.filter(
    (date) =>
      date < snapshot.today ||
      (active &&
        date <= windowEnd &&
        targets.length > 0 &&
        targets.every((deviceId) =>
          snapshot.lineView.some((line) => line.deviceId === deviceId && line.day === weekdayOf(date) && line.converged),
        )),
  ).length;

  const days = new Set(dates.slice(0, 7).map(weekdayOf) as string[]);
  const confirmed = targets.filter((deviceId) => {
    const lines = snapshot.lineView.filter((line) => line.deviceId === deviceId && days.has(line.day));
    return lines.length > 0 && lines.every((line) => line.converged);
  }).length;

  return {
    override,
    past,
    active,
    phase,
    targets,
    excluded,
    devices,
    counts,
    confirmed,
    writtenDates,
    totalDates: dates.length,
  };
}

export interface OverrideLists {
  /** Planned, active and switched-off ones, the soonest first. */
  current: OverrideView[];
  /** The latest first. */
  past: OverrideView[];
}

export function overrideLists(snapshot: DateOverrideSnapshot): OverrideLists {
  const views = snapshot.overrides.map((override) => overrideView(snapshot, override));
  return {
    current: views
      .filter((view) => !view.past)
      .sort((a, b) => a.override.dateFrom.localeCompare(b.override.dateFrom)),
    past: views.filter((view) => view.past).sort((a, b) => b.override.dateTo.localeCompare(a.override.dateTo)),
  };
}

/** 「예정 + 적용 중」 — the number on the tab. */
export function openOverrideCount(snapshot: DateOverrideSnapshot | null): number {
  return snapshot?.overrides.filter((override) => override.enabled && override.dateTo >= snapshot.today).length ?? 0;
}

export interface OverrideSummary {
  planned: number;
  active: number;
  retrying: number;
  failed: number;
  baselineKnown: number;
  deviceCount: number;
}

/** The header's numbers: overrides for the first two, devices for the rest. */
export function overrideSummary(snapshot: DateOverrideSnapshot, lists: OverrideLists): OverrideSummary {
  const jobsIn = (state: DeviceJob["state"]) => snapshot.jobs.filter((job) => job.state === state).length;
  return {
    planned: lists.current.filter((view) => view.phase === "planned").length,
    active: lists.current.filter((view) => view.active).length,
    retrying: jobsIn("retrying"),
    failed: jobsIn("failed"),
    baselineKnown: snapshot.devices.filter((deviceId) => hasBaseline(snapshot, deviceId)).length,
    deviceCount: snapshot.devices.length,
  };
}

export function baselineLine(snapshot: DateOverrideSnapshot, deviceId: number, day: OpsDayKey): LineValue | null {
  const baseline = snapshot.baselines.find((found) => found.deviceId === deviceId);
  return baseline?.lines[OPS_DAY_ORDER.indexOf(day)] ?? null;
}

export function hasBaseline(snapshot: DateOverrideSnapshot, deviceId: number): boolean {
  return OPS_DAY_ORDER.every((day) => baselineLine(snapshot, deviceId, day) !== null);
}

export function sameLine(a: LineValue, b: LineValue): boolean {
  return a.closed === b.closed && (a.closed || (a.openMinutes === b.openMinutes && a.closeMinutes === b.closeMinutes));
}

/** Whether an hours override differs from the weekly line it stands in for. */
export function kindIsChange(kind: Extract<OverrideKind, { type: "hours" }>, baseline: LineValue): boolean {
  return !sameLine({ closed: false, openMinutes: kind.openMinutes, closeMinutes: kind.closeMinutes }, baseline);
}

/** The baseline `deviceIds` share for `day`; `null` when one is unknown or two differ. */
export function commonBaseline(
  snapshot: DateOverrideSnapshot,
  deviceIds: readonly number[],
  day: OpsDayKey,
): LineValue | null {
  const lines = deviceIds.map((deviceId) => baselineLine(snapshot, deviceId, day));
  const [first] = lines;
  return first && lines.every((line) => line && sameLine(line, first)) ? first : null;
}

const PHASE_TONE: Record<OverridePhase, StatusTone> = {
  disabled: "outline",
  planned: "outline",
  noTargets: "outline",
  held: "held",
  verifying: "active",
  retrying: "caution",
  verified: "success",
  partial: "caution",
  failed: "critical",
  restoring: "active",
  restoreFailed: "critical",
  restored: "muted",
};

export function phaseTone(phase: OverridePhase): StatusTone {
  return PHASE_TONE[phase];
}

/** What the calendar marks a date with; several overrides on one date show the most pressing one. */
export type CalendarMark = "attention" | "verifying" | "verified" | "planned" | "restored";

const MARK_ORDER: CalendarMark[] = ["attention", "verifying", "verified", "planned", "restored"];

const PHASE_MARK: Record<OverridePhase, CalendarMark | null> = {
  disabled: null,
  noTargets: null,
  planned: "planned",
  held: "attention",
  verifying: "verifying",
  retrying: "attention",
  verified: "verified",
  partial: "attention",
  failed: "attention",
  restoring: "verifying",
  restoreFailed: "attention",
  restored: "restored",
};

export function calendarMarks(
  snapshot: DateOverrideSnapshot,
  views: readonly OverrideView[],
): Map<string, { mark: CalendarMark; titles: string[] }> {
  const windowEnd = addDays(snapshot.today, WINDOW_DAYS);
  const marks = new Map<string, { mark: CalendarMark; titles: string[] }>();
  for (const view of views) {
    const phaseMark = PHASE_MARK[view.phase];
    if (!phaseMark) continue;
    for (const date of datesIn(view.override.dateFrom, view.override.dateTo)) {
      // The far end of a range that has begun is not on the devices yet.
      const mark = view.active && date > windowEnd ? "planned" : phaseMark;
      const known = marks.get(date);
      marks.set(date, {
        mark: known && MARK_ORDER.indexOf(known.mark) < MARK_ORDER.indexOf(mark) ? known.mark : mark,
        titles: [...(known?.titles ?? []), view.override.title],
      });
    }
  }
  return marks;
}

/** Six weeks at most, Monday first, around `month` (`"YYYY-MM"`). */
export function monthGrid(month: string): string[][] {
  const first = `${month}-01`;
  const start = addDays(first, -OPS_DAY_ORDER.indexOf(weekdayOf(first)));
  const weeks = Array.from({ length: 6 }, (_, week) => Array.from({ length: 7 }, (_, day) => addDays(start, week * 7 + day)));
  return weeks.filter((week) => week.some((date) => date.startsWith(month)));
}

export function shiftMonth(month: string, by: 1 | -1): string {
  return addDays(`${month}-15`, by * 30).slice(0, 7);
}

/** What the dialog holds while the operator fills it in. */
export interface OverrideDraft {
  id: string | null;
  title: string;
  kind: "closed" | "hours";
  /** `null` until a whole time has been typed. */
  openMinutes: number | null;
  closeMinutes: number | null;
  dateFrom: string;
  dateTo: string;
  scope: "all" | "pick";
  /** Used while `scope` is `"pick"`. */
  deviceIds: number[];
  enabled: boolean;
}

export type DraftProblem = "dates" | "datesPast" | "hours" | "devices" | { overlap: string };

export function newDraft(snapshot: DateOverrideSnapshot): OverrideDraft {
  return {
    id: null,
    title: "",
    kind: "closed",
    openMinutes: null,
    closeMinutes: null,
    dateFrom: snapshot.today,
    dateTo: snapshot.today,
    scope: "all",
    deviceIds: [...snapshot.devices],
    enabled: true,
  };
}

export function draftFrom(override: DateOverride, snapshot: DateOverrideSnapshot): OverrideDraft {
  const { kind, scope } = override;
  return {
    id: override.id,
    title: override.title,
    kind: kind.type,
    openMinutes: kind.type === "hours" ? kind.openMinutes : null,
    closeMinutes: kind.type === "hours" ? kind.closeMinutes : null,
    dateFrom: override.dateFrom,
    dateTo: override.dateTo,
    scope: scope.type === "all" ? "all" : "pick",
    // Devices it names that are not on this PC now stay in it.
    deviceIds:
      scope.type === "include" ? [...scope.deviceIds] : snapshot.devices.filter((id) => scopeIncludes(scope, id)),
    enabled: override.enabled,
  };
}

/** `null` while the hours are not filled in. */
export function draftInput(draft: OverrideDraft): DateOverrideInput | null {
  const { id, title, dateFrom, dateTo, enabled, openMinutes, closeMinutes } = draft;
  if (draft.kind === "hours" && (openMinutes === null || closeMinutes === null)) return null;
  return {
    id,
    title: title.trim(),
    kind:
      draft.kind === "closed"
        ? { type: "closed" }
        : { type: "hours", openMinutes: openMinutes as number, closeMinutes: closeMinutes as number },
    dateFrom,
    dateTo,
    scope:
      draft.scope === "all"
        ? { type: "all" }
        : { type: "include", deviceIds: [...draft.deviceIds].sort((a, b) => a - b) },
    enabled,
  };
}

/** Why the draft cannot be saved — the engine's own rules (`book.rs`), plus dates that have all passed. */
export function draftProblems(draft: OverrideDraft, snapshot: DateOverrideSnapshot): DraftProblem[] {
  const problems: DraftProblem[] = [];
  const datesOk = draft.dateFrom !== "" && draft.dateTo !== "" && draft.dateFrom <= draft.dateTo;
  if (!datesOk) problems.push("dates");
  else if (draft.dateTo < snapshot.today) problems.push("datesPast");

  const { openMinutes: open, closeMinutes: close } = draft;
  if (draft.kind === "hours" && (open === null || close === null || open >= close)) problems.push("hours");
  if (draft.scope === "pick" && draft.deviceIds.length === 0) problems.push("devices");

  const existing = snapshot.overrides.find((override) => override.id === draft.id);
  const candidate: ScopedOverride = {
    scope: draft.scope === "all" ? { type: "all" } : { type: "include", deviceIds: draft.deviceIds },
    conflictExclusions: existing?.conflictExclusions ?? [],
  };
  const overlapping =
    datesOk &&
    draft.enabled &&
    snapshot.overrides.find((other) => {
      if (other.id === draft.id || !other.enabled) return false;
      if (other.dateFrom > draft.dateTo || draft.dateFrom > other.dateTo) return false;
      for (let id = DEVICE_ID_MIN; id <= DEVICE_ID_MAX; id += 1) {
        if (appliesTo(candidate, id) && appliesTo(other, id)) return true;
      }
      return false;
    });
  if (overlapping) problems.push({ overlap: overlapping.title });
  return problems;
}

/** The weekend that is on or comes next: from Saturday, or from today once that is Sunday. */
export function thisWeekend(today: string): { from: string; to: string } {
  const index = OPS_DAY_ORDER.indexOf(weekdayOf(today));
  return index === 6 ? { from: today, to: today } : { from: addDays(today, 5 - index), to: addDays(today, 6 - index) };
}
