import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { TimeInput24 } from "@/components/ui/time-input";
import { isEqualTimeDay, useOperatingHoursStore } from "@/stores/operatingHoursStore";
import { dayLabelKey, OPS_DAY_META, OPS_DAY_ORDER, type OpsDayKey } from "./dayMeta";
import { isInvalidDay } from "./diff";
import { timeInputValueToMinutes } from "./time";

/** The quick picks beside the day chips: each replaces the picked days with its set. */
const DAY_PRESETS: { labelKey: string; days: readonly OpsDayKey[] }[] = [
  { labelKey: "OperatingHours_Apply_Preset_Weekdays", days: ["MON", "TUE", "WED", "THU", "FRI"] },
  { labelKey: "OperatingHours_Apply_Preset_Weekend", days: ["SAT", "SUN"] },
  { labelKey: "OperatingHours_Apply_Preset_All", days: OPS_DAY_ORDER },
];

/** A time to start the form from (a row's "이 시간으로 여러 요일 설정"); a new `nonce` fills it again. */
export interface ApplyToDaysPrefill {
  open: string;
  close: string;
  closed: boolean;
  nonce: number;
}

/**
 * "Enter the time first, then pick the days" — one open/close pair (or "closed") is typed once and
 * written to every weekday the operator picks, instead of once per row of the table below.
 *
 * The time fields start empty, so the time is something the operator enters rather than a default
 * the days inherit, and "apply" stays off until there is both a time and at least one day. Two equal
 * times are not a time (`isEqualTimeDay`): 00:00–00:00 would be read as a closed day, so "apply"
 * stays off and a message points at the "휴무로 적용" switch instead of closing the days for the
 * operator. A pair that cannot be sent (`isInvalidDay`: open must be before close — no overnight) keeps
 * "apply" off the same way, with the invalid-hours message. Picking days changes nothing by itself; days that are not picked keep their row as it
 * is. It edits the same on-screen rows the table does (`setServerDays`) — nothing is saved to the
 * server or written to a device until the operator presses "서버로 전송" or one of the device send
 * buttons.
 *
 * While the pane holds the rows still (a load or a save is replacing them) it passes `lockReason`
 * and "apply" is off: it points at the pane's reason line by `id`, and `text` is its tooltip — on a
 * wrapper, since a disabled button takes no pointer events and a `title` on it would never show.
 * Typing a time and picking days stay open meanwhile: that is this form's own state, not rows a
 * landing load would replace. So do the quick picks (평일/주말/매일), which only replace the picked days.
 *
 * `prefill` puts a row's time in the fields (a new `nonce` each time), clears the picked days — the time is
 * given, the days are still the operator's pick — and moves focus to the first day chip.
 */
export function ApplyToDaysForm({
  lockReason,
  prefill,
}: {
  lockReason?: { id: string; text: string };
  prefill?: ApplyToDaysPrefill;
}) {
  const { t } = useTranslation();
  const setServerDays = useOperatingHoursStore((state) => state.setServerDays);
  const daysLabelId = useId();
  const quickLabelId = useId();
  const equalTimesId = useId();
  const rangeInvalidId = useId();
  const openId = useId();
  const closeId = useId();
  const openErrorId = useId();
  const closeErrorId = useId();
  const firstChipRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState("");
  const [close, setClose] = useState("");
  const [closed, setClosed] = useState(false);
  const [days, setDays] = useState<OpsDayKey[]>([]);
  // Text in a time field that is not a time: "apply" stays off rather than writing the last good time.
  const [openBad, setOpenBad] = useState(false);
  const [closeBad, setCloseBad] = useState(false);

  useEffect(() => {
    if (!prefill) {
      return;
    }
    setOpen(prefill.open);
    setClose(prefill.close);
    setClosed(prefill.closed);
    setDays([]);
    firstChipRef.current?.focus();
    // Only a new nonce is a new fill; the rest of the object rides along with it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefill?.nonce]);

  const timesEntered = open !== "" && close !== "";
  const equalTimes =
    timesEntered &&
    isEqualTimeDay({
      isClosed: closed,
      openMinutes: timeInputValueToMinutes(open),
      closeMinutes: timeInputValueToMinutes(close),
    });
  // Two whole times that cannot be sent (`isInvalidDay`: overnight, e.g. 22:00–02:00). Equal times keep their own message.
  const rangeInvalid =
    timesEntered &&
    !closed &&
    !equalTimes &&
    !openBad &&
    !closeBad &&
    isInvalidDay({
      isClosed: false,
      openMinutes: timeInputValueToMinutes(open),
      closeMinutes: timeInputValueToMinutes(close),
    });
  const hasTime = closed || (timesEntered && !equalTimes && !rangeInvalid && !openBad && !closeBad);
  // A field's own message, under it; a closed form greys the fields out and needs no time from them.
  const openBadShown = openBad && !closed;
  const closeBadShown = closeBad && !closed;
  const describedBy = (bad: boolean, errorId: string) =>
    [bad && errorId, equalTimes && equalTimesId, rangeInvalid && rangeInvalidId].filter(Boolean).join(" ") || undefined;
  // The reason for being held off is what "apply" points at; the time messages stay on the fields.
  const applyDescribedBy =
    lockReason?.id ?? (equalTimes ? equalTimesId : rangeInvalid ? rangeInvalidId : undefined);

  const toggleDay = (key: OpsDayKey) =>
    setDays((current) => (current.includes(key) ? current.filter((day) => day !== key) : [...current, key]));

  const apply = () => {
    // Closing a day leaves its stored open/close as they are, like the row's own "휴무" switch.
    setServerDays(
      days,
      closed
        ? { isClosed: true }
        : { isClosed: false, openMinutes: timeInputValueToMinutes(open), closeMinutes: timeInputValueToMinutes(close) },
    );
    // The time stays for the next batch of days; the picked days do not, so the next apply is a new pick.
    setDays([]);
  };

  return (
    <div
      role="group"
      aria-label={t("OperatingHours_Apply_Title")}
      className="@container space-y-2 rounded-md border border-border bg-canvas p-3"
    >
      {/* 24-hour "HH:MM" fields. In a narrow form (a container query on this group) the labels sit above the fields so
          both fields keep one line. */}
      <div className="flex flex-wrap items-end gap-x-3 gap-y-2">
        <div className="flex flex-col gap-1">
          <div className="flex flex-col gap-1 text-sm @md:flex-row @md:items-center @md:gap-2">
            <label htmlFor={openId} className="text-xs text-muted-foreground">
              {t("OperatingHours_Column_Open")}
            </label>
            <TimeInput24
              id={openId}
              className="w-20 tabular-nums"
              disabled={closed}
              value={open}
              aria-invalid={equalTimes || rangeInvalid || undefined}
              aria-describedby={describedBy(openBadShown, openErrorId)}
              onChange={setOpen}
              onInvalidChange={setOpenBad}
            />
          </div>
          {openBadShown && (
            <p id={openErrorId} role="alert" className="text-xs text-[var(--conn-critical)]">
              {t("TimeInput_Invalid")}
            </p>
          )}
        </div>
        <div className="flex flex-col gap-1">
          <div className="flex flex-col gap-1 text-sm @md:flex-row @md:items-center @md:gap-2">
            <label htmlFor={closeId} className="text-xs text-muted-foreground">
              {t("OperatingHours_Column_Close")}
            </label>
            <TimeInput24
              id={closeId}
              className="w-20 tabular-nums"
              disabled={closed}
              value={close}
              aria-invalid={equalTimes || rangeInvalid || undefined}
              aria-describedby={describedBy(closeBadShown, closeErrorId)}
              onChange={setClose}
              onInvalidChange={setCloseBad}
            />
          </div>
          {closeBadShown && (
            <p id={closeErrorId} role="alert" className="text-xs text-[var(--conn-critical)]">
              {t("TimeInput_Invalid")}
            </p>
          )}
        </div>
        <div className="flex items-center gap-2 text-sm @md:h-9">
          <span className="whitespace-nowrap text-xs text-muted-foreground">{t("OperatingHours_Apply_Closed")}</span>
          <Switch checked={closed} onCheckedChange={setClosed} aria-label={t("OperatingHours_Apply_Closed")} />
        </div>
      </div>
      {equalTimes && (
        <p id={equalTimesId} role="alert" className="text-sm text-[var(--conn-critical)]">
          {t("OperatingHours_Error_EqualTimes", { closed: t("OperatingHours_Apply_Closed") })}
        </p>
      )}
      {rangeInvalid && (
        <p id={rangeInvalidId} role="alert" className="text-sm text-[var(--conn-critical)]">
          {t("OperatingHours_Error_InvalidHours")}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span id={daysLabelId} className="text-xs text-muted-foreground">
          {t("OperatingHours_Apply_Days")}
        </span>
        <div role="group" aria-labelledby={daysLabelId} className="flex gap-1">
          {OPS_DAY_META.map((meta, index) => {
            const picked = days.includes(meta.key);
            return (
              <Button
                key={meta.key}
                ref={index === 0 ? firstChipRef : undefined}
                size="sm"
                variant={picked ? "default" : "outline"}
                aria-pressed={picked}
                onClick={() => toggleDay(meta.key)}
              >
                {t(dayLabelKey(meta.key))}
              </Button>
            );
          })}
        </div>
        {/* The quick picks wrap as one block with their label, set apart from the chips by a rule. */}
        <div className="flex items-center gap-x-2 border-l border-border pl-3">
          <span id={quickLabelId} className="whitespace-nowrap text-xs text-muted-foreground">
            {t("OperatingHours_Apply_Quick")}
          </span>
          <div role="group" aria-labelledby={quickLabelId} className="flex gap-1">
            {DAY_PRESETS.map((preset) => {
              const matches = days.length === preset.days.length && preset.days.every((day) => days.includes(day));
              return (
                <Button
                  key={preset.labelKey}
                  size="sm"
                  variant={matches ? "default" : "ghost"}
                  aria-pressed={matches}
                  onClick={() => setDays([...preset.days])}
                  className="whitespace-nowrap"
                >
                  {t(preset.labelKey)}
                </Button>
              );
            })}
          </div>
        </div>
        <span className="ml-auto" title={lockReason?.text}>
          <Button
            size="sm"
            disabled={!hasTime || days.length === 0 || lockReason !== undefined}
            aria-describedby={applyDescribedBy}
            onClick={apply}
          >
            {t("OperatingHours_Apply_Button")}
          </Button>
        </span>
      </div>
    </div>
  );
}
