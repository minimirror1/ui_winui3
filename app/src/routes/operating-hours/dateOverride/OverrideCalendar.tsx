import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { DateOverrideSnapshot } from "@/ipc/dateOverride";
import { localeTag } from "@/i18n/languages";
import { cn } from "@/lib/cn";
import { dayLabelKey, OPS_DAY_ORDER } from "../dayMeta";
import { calendarMarks, monthGrid, shiftMonth, type CalendarMark, type OverrideView } from "./model";

const MARK_CLASS: Record<CalendarMark, string> = {
  verified: "bg-[var(--conn-success-fg)]",
  attention: "bg-[var(--conn-caution-fg)]",
  verifying: "bg-[var(--ops-override)]",
  planned: "border border-muted-foreground",
  restored: "bg-muted-foreground",
};

const MARK_KEY: Record<CalendarMark, string> = {
  verified: "DateOverride_Legend_Verified",
  attention: "DateOverride_Legend_Retrying",
  verifying: "DateOverride_Legend_Verifying",
  planned: "DateOverride_Legend_Planned",
  restored: "DateOverride_Legend_Restored",
};

/** A month with a bar under each date that has an override. Only looks: the list beside it is where one is edited. */
export function OverrideCalendar({ snapshot, views }: { snapshot: DateOverrideSnapshot; views: OverrideView[] }) {
  const { t, i18n } = useTranslation();
  const [month, setMonth] = useState(() => snapshot.today.slice(0, 7));
  const marks = calendarMarks(snapshot, views);
  const monthText = new Intl.DateTimeFormat(localeTag(i18n.language), {
    year: "numeric",
    month: "long",
    timeZone: "UTC",
  }).format(new Date(`${month}-01T00:00:00Z`));

  return (
    <section aria-label={t("DateOverride_Calendar_Label")} className="rounded-lg border border-border p-3">
      <div className="mb-1 flex items-center">
        <h3 aria-live="polite" className="mr-auto text-sm font-semibold">
          {monthText}
        </h3>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t("DateOverride_Calendar_Prev")}
          onClick={() => setMonth(shiftMonth(month, -1))}
        >
          <ChevronLeft size={14} aria-hidden="true" />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t("DateOverride_Calendar_Next")}
          onClick={() => setMonth(shiftMonth(month, 1))}
        >
          <ChevronRight size={14} aria-hidden="true" />
        </Button>
      </div>
      <table className="w-full table-fixed text-center text-xs tabular-nums">
        <caption className="sr-only">{monthText}</caption>
        <thead>
          <tr>
            {OPS_DAY_ORDER.map((day) => (
              <th key={day} scope="col" className="py-1 font-normal text-muted-foreground">
                {t(dayLabelKey(day))}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {monthGrid(month).map((week) => (
            <tr key={week[0]}>
              {week.map((date) => {
                const marked = marks.get(date);
                const isToday = date === snapshot.today;
                return (
                  <td
                    key={date}
                    aria-current={isToday ? "date" : undefined}
                    title={marked?.titles.filter(Boolean).join(" · ") || undefined}
                    className={cn("p-0.5", !date.startsWith(month) && "text-muted-foreground")}
                  >
                    <span
                      className={cn(
                        "flex h-7 flex-col items-center justify-center gap-0.5 rounded-md border border-transparent",
                        isToday && "border-primary font-semibold",
                      )}
                    >
                      {Number(date.slice(8))}
                      {marked && (
                        <>
                          <span
                            aria-hidden="true"
                            data-mark={marked.mark}
                            className={cn("h-1 w-5 rounded-full", MARK_CLASS[marked.mark])}
                          />
                          <span className="sr-only">{t(MARK_KEY[marked.mark])}</span>
                        </>
                      )}
                    </span>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
        {(Object.keys(MARK_KEY) as CalendarMark[]).map((mark) => (
          <li key={mark} className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className={cn("h-1 w-3.5 rounded-full", MARK_CLASS[mark])} />
            {t(MARK_KEY[mark])}
          </li>
        ))}
      </ul>
    </section>
  );
}
