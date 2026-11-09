import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { useOperatingHoursStore } from "@/stores/operatingHoursStore";
import { dayLabelKey, OPS_DAY_META, type OpsDayKey } from "./dayMeta";
import { timeInputValueToMinutes } from "./time";

/**
 * "Enter the time first, then pick the days" — one open/close pair (or "closed") is typed once and
 * written to every weekday the operator picks, instead of once per row of the table below.
 *
 * The time fields start empty, so the time is something the operator enters rather than a default
 * the days inherit, and "apply" stays off until there is both a time and at least one day. Picking
 * days changes nothing by itself; days that are not picked keep their row as it is. It edits the
 * same on-screen rows the table does (`setServerDays`) — nothing is saved to the server or written
 * to a device until the operator presses "서버로 전송" or one of the device send buttons.
 */
export function ApplyToDaysForm() {
  const { t } = useTranslation();
  const setServerDays = useOperatingHoursStore((state) => state.setServerDays);
  const daysLabelId = useId();
  const [open, setOpen] = useState("");
  const [close, setClose] = useState("");
  const [closed, setClosed] = useState(false);
  const [days, setDays] = useState<OpsDayKey[]>([]);

  const hasTime = closed || (open !== "" && close !== "");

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
      className="space-y-3 rounded-md border border-[hsl(var(--border))] p-3"
    >
      <p className="text-xs font-medium text-[hsl(var(--muted-foreground))]">{t("OperatingHours_Apply_Title")}</p>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <label className="flex items-center gap-2 text-sm">
          <span className="text-xs text-[hsl(var(--muted-foreground))]">{t("OperatingHours_Column_Open")}</span>
          <Input
            type="time"
            className="w-28"
            disabled={closed}
            value={open}
            onChange={(event) => setOpen(event.target.value)}
          />
        </label>
        <label className="flex items-center gap-2 text-sm">
          <span className="text-xs text-[hsl(var(--muted-foreground))]">{t("OperatingHours_Column_Close")}</span>
          <Input
            type="time"
            className="w-28"
            disabled={closed}
            value={close}
            onChange={(event) => setClose(event.target.value)}
          />
        </label>
        <div className="flex items-center gap-2 text-sm">
          <span className="text-xs text-[hsl(var(--muted-foreground))]">{t("OperatingHours_Apply_Closed")}</span>
          <Switch checked={closed} onCheckedChange={setClosed} aria-label={t("OperatingHours_Apply_Closed")} />
        </div>
      </div>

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
        <Button size="sm" disabled={!hasTime || days.length === 0} onClick={apply} className="ml-auto">
          {t("OperatingHours_Apply_Button")}
        </Button>
      </div>
    </div>
  );
}
