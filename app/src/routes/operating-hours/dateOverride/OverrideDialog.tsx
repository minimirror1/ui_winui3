import { useId, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { FileText, Send, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { TimeInput24 } from "@/components/ui/time-input";
import { InlineAlert } from "@/components/InlineAlert";
import type { DateOverride, DateOverrideSnapshot } from "@/ipc/dateOverride";
import { useDeviceDisplayName } from "@/lib/useDeviceDisplayName";
import { useDateOverrideStore } from "@/stores/dateOverride";
import { captureErrorsInline, type InlineError } from "@/stores/toastStore";
import { deviceIdText } from "../devicePane/model";
import { RadioCard } from "../RadioCard";
import { minutesToTimeInputValue, timeInputValueToMinutes } from "../time";
import { addDays, weekdaysIn } from "./dates";
import {
  AUTO_RETRIES,
  commonBaseline,
  draftFrom,
  draftInput,
  draftProblems,
  hasBaseline,
  newDraft,
  thisWeekend,
  WINDOW_DAYS,
  type DraftProblem,
  type OverrideDraft,
} from "./model";
import { DAY_TURN, dateText, daysText, editFailureText, kindLine, lineText, whenText } from "./text";

/** The longest memo that still fits a list row. */
const MEMO_MAX = 60;

/** Adds a date override, or edits `editing`. Saving changes the list on this PC; the Rust worker does the rest. */
export function OverrideDialog({
  snapshot,
  editing,
  onClose,
}: {
  snapshot: DateOverrideSnapshot;
  editing: DateOverride | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const ids = useId();
  const saveOverride = useDateOverrideStore((state) => state.saveOverride);
  const [draft, setDraft] = useState<OverrideDraft>(() => (editing ? draftFrom(editing, snapshot) : newDraft(snapshot)));
  const [badTimes, setBadTimes] = useState({ open: false, close: false });
  // A problem the operator can only be told about once they have had their say is shown after a save was tried.
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<InlineError | null>(null);
  const firstFieldRef = useRef<HTMLInputElement>(null);

  const change = (patch: Partial<OverrideDraft>) => {
    setError(null);
    setDraft((current) => ({ ...current, ...patch }));
  };

  const { today } = snapshot;
  const hours = draft.kind === "hours";
  const typedBad = hours && (badTimes.open || badTimes.close);
  const problems = draftProblems(draft, snapshot);
  const has = (problem: DraftProblem) => problems.includes(problem);
  const overlap = problems.find((problem) => typeof problem === "object");
  const datesOk = !has("dates") && !has("datesPast");
  const hoursFilled = draft.openMinutes !== null && draft.closeMinutes !== null;
  const showHoursError = typedBad || (has("hours") && (hoursFilled || tried));

  const reached = draft.scope === "all" ? snapshot.devices : draft.deviceIds;
  // Every id the list offers: this PC's devices, and any the override names that is not here now.
  const pickable = [...new Set([...snapshot.devices, ...draft.deviceIds])].sort((a, b) => a - b);
  const unchecked = pickable.filter((id) => !draft.deviceIds.includes(id));

  const days = datesOk ? weekdaysIn(draft.dateFrom, draft.dateTo) : [];
  const daysLabel = daysText(days, t);
  const input = draftInput(draft);
  const valueText = input && !has("hours") && !typedBad ? lineText(kindLine(input.kind), t) : "—";
  const inWindow = datesOk && draft.dateFrom <= addDays(today, WINDOW_DAYS);
  const includesToday = datesOk && draft.dateFrom <= today;
  const unknownBaseline = reached.filter((id) => !hasBaseline(snapshot, id));
  const baselines = days.map((day) => commonBaseline(snapshot, reached, day));
  const sharedBaseline =
    baselines.length > 0 && baselines.every(Boolean) && new Set(baselines.map((line) => lineText(line!, t))).size === 1
      ? lineText(baselines[0]!, t)
      : null;
  const now = whenText(new Date().toISOString(), snapshot, t);

  const save = async () => {
    setTried(true);
    if (!input || typedBad || problems.length > 0) return;
    setSaving(true);
    setError(null);
    let shown = false;
    const failure = await captureErrorsInline(
      (raised) => {
        shown = true;
        setError(raised);
      },
      () => saveOverride(input),
    );
    setSaving(false);
    if (!failure) onClose();
    else if (!shown) setError({ message: editFailureText(failure, t) ?? t("DateOverride_Error_Save") });
  };

  const submitLabel = !draft.enabled || !inWindow ? "DateOverride_Dialog_Save" : "DateOverride_Dialog_Save_ApplyNow";

  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()} size="lg" initialFocusRef={firstFieldRef}>
      <DialogHeader>
        <DialogTitle>{t(editing ? "DateOverride_Dialog_Title_Edit" : "DateOverride_Dialog_Title_Add")}</DialogTitle>
        <DialogDescription>{t("DateOverride_Dialog_Desc")}</DialogDescription>
      </DialogHeader>
      <DialogBody className="space-y-4 text-sm">
        <Field labelId={`${ids}-kind`} label={t("DateOverride_Dialog_Kind")}>
          <div role="radiogroup" aria-labelledby={`${ids}-kind`} className="flex flex-wrap items-center gap-2">
            <RadioCard
              ref={draft.kind === "closed" ? firstFieldRef : undefined}
              name={`${ids}-kind`}
              checked={!hours}
              onSelect={() => change({ kind: "closed" })}
              title={t("DateOverride_Dialog_Kind_Closed")}
            />
            <RadioCard
              ref={hours ? firstFieldRef : undefined}
              name={`${ids}-kind`}
              checked={hours}
              onSelect={() => change({ kind: "hours" })}
              title={t("DateOverride_Dialog_Kind_Hours")}
            />
            {hours && (
              <>
                {(["open", "close"] as const).map((field) => {
                  const key = field === "open" ? "openMinutes" : "closeMinutes";
                  const minutes = draft[key];
                  return (
                    <span key={field} className="inline-flex items-center gap-1.5">
                      <label htmlFor={`${ids}-${field}`} className="text-xs text-muted-foreground">
                        {t(field === "open" ? "DateOverride_Dialog_Open" : "DateOverride_Dialog_Close")}
                      </label>
                      <TimeInput24
                        id={`${ids}-${field}`}
                        className="w-20 tabular-nums"
                        value={minutes === null ? "" : minutesToTimeInputValue(minutes)}
                        aria-invalid={showHoursError || undefined}
                        aria-describedby={showHoursError ? `${ids}-hours-error` : undefined}
                        onChange={(value) => change({ [key]: value === "" ? null : timeInputValueToMinutes(value) })}
                        onInvalidChange={(bad) => setBadTimes((current) => ({ ...current, [field]: bad }))}
                      />
                    </span>
                  );
                })}
                <span className="text-xs text-muted-foreground">{t("DateOverride_Dialog_NoOvernight")}</span>
              </>
            )}
          </div>
          {hours && showHoursError && (
            <Problem id={`${ids}-hours-error`}>
              {t(typedBad ? "TimeInput_Invalid" : "DateOverride_Error_InvalidHours")}
            </Problem>
          )}
        </Field>

        <Field labelId={`${ids}-date`} label={t("DateOverride_Dialog_Date")}>
          <div role="group" aria-labelledby={`${ids}-date`} className="flex flex-wrap items-center gap-2">
            <Input
              type="date"
              aria-label={t("DateOverride_Dialog_DateFrom")}
              value={draft.dateFrom}
              min={editing ? undefined : today}
              aria-invalid={!datesOk || undefined}
              aria-describedby={datesOk ? undefined : `${ids}-date-error`}
              onChange={(event) => {
                const dateFrom = event.target.value;
                // A start moved past the end takes the end along: one day, not an error to fix.
                change({ dateFrom, dateTo: draft.dateTo < dateFrom ? dateFrom : draft.dateTo });
              }}
            />
            <span aria-hidden="true">~</span>
            <Input
              type="date"
              aria-label={t("DateOverride_Dialog_DateTo")}
              value={draft.dateTo}
              min={draft.dateFrom || undefined}
              aria-invalid={!datesOk || undefined}
              aria-describedby={datesOk ? undefined : `${ids}-date-error`}
              onChange={(event) => change({ dateTo: event.target.value })}
            />
            <span className="flex gap-1.5 sm:ml-auto">
              {(
                [
                  ["DateOverride_Dialog_Quick_Today", { from: today, to: today }],
                  ["DateOverride_Dialog_Quick_Tomorrow", { from: addDays(today, 1), to: addDays(today, 1) }],
                  ["DateOverride_Dialog_Quick_Weekend", thisWeekend(today)],
                ] as const
              ).map(([key, range]) => (
                <Button
                  key={key}
                  variant="outline"
                  size="xs"
                  onClick={() => change({ dateFrom: range.from, dateTo: range.to })}
                >
                  {t(key)}
                </Button>
              ))}
            </span>
          </div>
          <p className="text-xs text-muted-foreground">
            {datesOk && `${dateText(draft.dateFrom, t)} ~ ${dateText(draft.dateTo, t)} · `}
            {t("DateOverride_Dialog_SameDayHint")}
          </p>
          {!datesOk && (
            <Problem id={`${ids}-date-error`}>
              {t(has("datesPast") ? "DateOverride_Error_PastDates" : "DateOverride_Error_InvalidDates")}
            </Problem>
          )}
          {overlap && <Problem>{t("DateOverride_Error_Overlap", { title: overlap.overlap })}</Problem>}
          {draft.enabled && inWindow && problems.length === 0 && !typedBad && (
            <Caution>
              {t(includesToday ? "DateOverride_Dialog_TodayNotice" : "DateOverride_Dialog_WindowNotice", {
                day: daysLabel,
                value: valueText,
              })}
            </Caution>
          )}
        </Field>

        <Field labelId={`${ids}-devices`} label={t("DateOverride_Dialog_Devices")}>
          <div role="radiogroup" aria-labelledby={`${ids}-devices`} className="flex flex-wrap items-center gap-2">
            <RadioCard
              name={`${ids}-devices`}
              checked={draft.scope === "all"}
              onSelect={() => change({ scope: "all" })}
              title={t("DateOverride_Dialog_Devices_All", { count: snapshot.devices.length })}
            />
            <RadioCard
              name={`${ids}-devices`}
              checked={draft.scope === "pick"}
              onSelect={() => change({ scope: "pick" })}
              title={t("DateOverride_Dialog_Devices_Pick")}
            />
          </div>
          {draft.scope === "pick" && (
            <>
              <p className="text-xs text-muted-foreground">{t("DateOverride_Dialog_Devices_PickHint")}</p>
              <div role="group" aria-labelledby={`${ids}-devices`} className="flex flex-wrap items-center gap-2">
                {pickable.map((id) => (
                  <DeviceCheck
                    key={id}
                    deviceId={id}
                    checked={draft.deviceIds.includes(id)}
                    onChange={(checked) =>
                      change({
                        deviceIds: checked ? [...draft.deviceIds, id] : draft.deviceIds.filter((other) => other !== id),
                      })
                    }
                  />
                ))}
                {unchecked.length > 0 && draft.deviceIds.length > 0 && (
                  <span className="text-xs text-muted-foreground">
                    {t("DateOverride_Dialog_Devices_Count", {
                      selected: draft.deviceIds.length,
                      excluded: unchecked.map(deviceIdText).join(", "),
                    })}
                  </span>
                )}
              </div>
              {has("devices") && <Problem>{t("DateOverride_Error_NoDevices")}</Problem>}
            </>
          )}
          {unknownBaseline.length > 0 && (
            <Caution>
              {t("DateOverride_Error_BaselineUnknown", { devices: unknownBaseline.map(deviceIdText).join(", ") })}
            </Caution>
          )}
        </Field>

        <Field labelFor={`${ids}-memo`} label={t("DateOverride_Dialog_Memo")}>
          <Input
            id={`${ids}-memo`}
            className="w-full"
            value={draft.title}
            maxLength={MEMO_MAX}
            placeholder={t("DateOverride_Dialog_MemoPlaceholder")}
            onChange={(event) => change({ title: event.target.value })}
          />
        </Field>

        {datesOk && (
          <Field labelId={`${ids}-preview`} label={t("DateOverride_Dialog_Preview")}>
            <dl
              aria-labelledby={`${ids}-preview`}
              className="grid gap-x-3 gap-y-1.5 rounded-md bg-muted px-3 py-2 text-xs sm:grid-cols-[10rem_1fr]"
            >
              <dt className="font-semibold">
                {inWindow
                  ? t("DateOverride_Dialog_Preview_Immediate", { time: now })
                  : t("DateOverride_Dialog_Preview_Restore", {
                      when: `${dateText(addDays(draft.dateFrom, -WINDOW_DAYS), t)} ${DAY_TURN}`,
                    })}
              </dt>
              <dd>
                {t("DateOverride_Dialog_Preview_ImmediateBody", { day: daysLabel, value: valueText, retries: AUTO_RETRIES })}
              </dd>
              <dt className="font-semibold">
                {t("DateOverride_Dialog_Preview_Restore", { when: `${dateText(addDays(draft.dateTo, 1), t)} ${DAY_TURN}` })}
              </dt>
              <dd>
                {t("DateOverride_Dialog_Preview_RestoreBody", {
                  day: daysLabel,
                  baseline: sharedBaseline ?? t("DateOverride_Dialog_Preview_PerDevice"),
                })}
              </dd>
              {sharedBaseline && unknownBaseline.length === 0 && (
                <>
                  <dt className="font-semibold">{t("DateOverride_Dialog_Preview_Baseline")}</dt>
                  <dd>
                    {t("DateOverride_Dialog_Preview_BaselineBody", {
                      count: reached.length,
                      day: daysLabel,
                      value: sharedBaseline,
                    })}
                  </dd>
                </>
              )}
            </dl>
          </Field>
        )}
      </DialogBody>
      {error && (
        <div className="mt-3">
          <InlineAlert error={error} onDismiss={() => setError(null)} />
        </div>
      )}
      <DialogFooter>
        <p className="mr-auto flex items-center gap-1.5 text-xs text-muted-foreground">
          <FileText size={13} aria-hidden="true" className="shrink-0" />
          {draft.enabled && datesOk && !inWindow
            ? t("DateOverride_Dialog_Save_Later", {
                when: `${dateText(addDays(draft.dateFrom, -WINDOW_DAYS), t)} ${DAY_TURN}`,
              })
            : t("DateOverride_Dialog_AuditNote")}
        </p>
        <Button variant="outline" disabled={saving} onClick={onClose}>
          {t("DateOverride_Dialog_Cancel")}
        </Button>
        <Button
          pending={saving}
          disabled={typedBad || problems.some((problem) => problem !== "hours" || hoursFilled)}
          onClick={() => void save()}
          icon={<Send size={14} aria-hidden="true" />}
        >
          {t(submitLabel)}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

function Field({
  label,
  labelId,
  labelFor,
  children,
}: {
  label: string;
  labelId?: string;
  labelFor?: string;
  children: ReactNode;
}) {
  return (
    <div className="grid gap-x-3 gap-y-1.5 sm:grid-cols-[4.5rem_1fr]">
      {labelFor ? (
        <label htmlFor={labelFor} className="pt-1.5 font-semibold">
          {label}
        </label>
      ) : (
        <span id={labelId} className="pt-1.5 font-semibold">
          {label}
        </span>
      )}
      <div className="min-w-0 space-y-1.5">{children}</div>
    </div>
  );
}

function Problem({ id, children }: { id?: string; children: ReactNode }) {
  return (
    <p id={id} role="alert" className="text-xs text-[var(--conn-critical)]">
      {children}
    </p>
  );
}

function Caution({ children }: { children: ReactNode }) {
  return (
    <p
      role="status"
      className="flex items-start gap-2 rounded-md border-l-2 border-[var(--callout-caution-border)] bg-[var(--conn-caution-bg)] px-2.5 py-1.5 text-xs"
    >
      <TriangleAlert size={14} aria-hidden="true" className="mt-px shrink-0 text-[var(--conn-caution-fg)]" />
      <span>{children}</span>
    </p>
  );
}

function DeviceCheck({
  deviceId,
  checked,
  onChange,
}: {
  deviceId: number;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const name = useDeviceDisplayName(deviceId);
  return (
    <label className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md border border-border px-2 text-xs hover:bg-muted">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="size-4 accent-primary"
      />
      <span className="font-semibold">{deviceIdText(deviceId)}</span>
      <span className="text-muted-foreground">{name}</span>
    </label>
  );
}
