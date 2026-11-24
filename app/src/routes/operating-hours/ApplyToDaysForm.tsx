import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { isEqualTimeDay, useOperatingHoursStore } from "@/stores/operatingHoursStore";
import { dayLabelKey, OPS_DAY_META, type OpsDayKey } from "./dayMeta";
import { timeInputValueToMinutes } from "./time";

/**
 * "Enter the time first, then pick the days" — one open/close pair (or "closed") is typed once and
 * written to every weekday the operator picks, instead of once per row of the table above.
 *
 * The time fields start empty, so the time is something the operator enters rather than a default
 * the days inherit, and "apply" stays off until there is both a time and at least one day. Two equal
 * times are not a time (`isEqualTimeDay`): 00:00–00:00 would be read as a closed day, so "apply"
 * stays off and a message points at the "휴무로 적용" switch instead of closing the days for the
 * operator. Picking days changes nothing by itself; days that are not picked keep their row as it
 * is. It edits the same on-screen rows the table does (`setServerDays`) — nothing is saved to the
 * server or written to a device until the operator presses "서버로 전송" or one of the device send
 * buttons.
 *
 * While the pane holds the rows still (a load or a save is replacing them) it passes `lockReason`
 * and "apply" is off: it points at the pane's reason line by `id`, and `text` is its tooltip — on a
 * wrapper, since a disabled button takes no pointer events and a `title` on it would never show.
 * Typing a time and picking days stay open meanwhile: that is this form's own state, not rows a
 * landing load would replace.
 */
export function ApplyToDaysForm({ lockReason }: { lockReason?: { id: string; text: string } }) {
  const { t } = useTranslation();
  const setServerDays = useOperatingHoursStore((state) => state.setServerDays);
  const daysLabelId = useId();
  const equalTimesId = useId();
  const [open, setOpen] = useState("");
  const [close, setClose] = useState("");
  const [closed, setClosed] = useState(false);
  const [days, setDays] = useState<OpsDayKey[]>([]);

  const timesEntered = open !== "" && close !== "";
  const equalTimes =
    timesEntered &&
    isEqualTimeDay({
      isClosed: closed,
      openMinutes: timeInputValueToMinutes(open),
      closeMinutes: timeInputValueToMinutes(close),
    });
  const hasTime = closed || (timesEntered && !equalTimes);
  // The reason for being held off is what "apply" points at; the equal-times message stays on the fields.
  const applyDescribedBy = lockReason?.id ?? (equalTimes ? equalTimesId : undefined);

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
      className="@container space-y-2 rounded-md border border-[hsl(var(--border))] p-3"
    >
      <p className="text-xs font-medium text-[hsl(var(--muted-foreground))]">{t("OperatingHours_Apply_Title")}</p>

      {/* Each time field is w-36 so a 12-hour value ("오후 03:50") fits in WebView2's wider fonts. In a narrow form
          (a container query on this group) the labels sit above the fields so both fields keep one line. */}
      <div className="flex flex-wrap items-end gap-x-3 gap-y-2">
        <label className="flex flex-col gap-1 text-sm @md:flex-row @md:items-center @md:gap-2">
          <span className="text-xs text-[hsl(var(--muted-foreground))]">{t("OperatingHours_Column_Open")}</span>
          <Input
            type="time"
            className="w-36"
            disabled={closed}
            value={open}
            aria-invalid={equalTimes || undefined}
            aria-describedby={equalTimes ? equalTimesId : undefined}
            onChange={(event) => setOpen(event.target.value)}
          />
        </label>
        <label className="flex flex-col gap-1 text-sm @md:flex-row @md:items-center @md:gap-2">
          <span className="text-xs text-[hsl(var(--muted-foreground))]">{t("OperatingHours_Column_Close")}</span>
          <Input
            type="time"
            className="w-36"
            disabled={closed}
            value={close}
            aria-invalid={equalTimes || undefined}
            aria-describedby={equalTimes ? equalTimesId : undefined}
            onChange={(event) => setClose(event.target.value)}
          />
        </label>
        <div className="flex items-center gap-2 text-sm @md:h-9">
          <span className="whitespace-nowrap text-xs text-[hsl(var(--muted-foreground))]">{t("OperatingHours_Apply_Closed")}</span>
          <Switch checked={closed} onCheckedChange={setClosed} aria-label={t("OperatingHours_Apply_Closed")} />
        </div>
      </div>
      {equalTimes && (
        <p id={equalTimesId} role="alert" className="break-keep text-xs text-[var(--conn-critical)]">
          {t("OperatingHours_Error_EqualTimes", { closed: t("OperatingHours_Apply_Closed") })}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span id={daysLabelId} className="text-xs text-[hsl(var(--muted-foreground))]">
          {t("OperatingHours_Apply_Days")}
        </span>
        <div role="group" aria-labelledby={daysLabelId} className="flex gap-1">
          {OPS_DAY_META.map((meta) => {
            const picked = days.includes(meta.key);
            return (
              <Button
                key={meta.key}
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
