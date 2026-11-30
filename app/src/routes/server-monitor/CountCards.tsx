import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import type { BackendTrafficCountsDto } from "@/ipc/BackendTrafficCountsDto";

/**
 * Port of the four count cards + "Clear counts" button (`ServerMonitorPage.xaml:41-127`). Clearing
 * resets only these four counters — the traffic log below is untouched
 * (`ClearCountsCommand_ResetsCountsWithoutClearingTrafficEntries`).
 *
 * One card: a header (title, the caller's `action`, reset) over four equal-width stat tiles. The error
 * count turns --conn-critical only while it is above zero (ISA-101: colour means abnormal); at zero it
 * reads like the other three.
 */
export function CountCards({
  counts,
  onClearCounts,
  action,
}: {
  counts: BackendTrafficCountsDto;
  onClearCounts: () => void;
  action?: ReactNode;
}) {
  const { t } = useTranslation();

  const cards: { labelKey: string; value: number; alarm?: boolean }[] = [
    { labelKey: "ServerMonitor_Count_Request", value: counts.requestCount },
    { labelKey: "ServerMonitor_Count_Response", value: counts.responseCount },
    { labelKey: "ServerMonitor_Count_Error", value: counts.errorCount, alarm: counts.errorCount > 0 },
    { labelKey: "ServerMonitor_Count_Total", value: counts.totalCount },
  ];

  return (
    <section className="space-y-3 rounded-lg border border-border bg-card p-4 shadow-surface">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-sm font-semibold">{t("ServerMonitor_Counts_Title")}</h2>
        <div className="ml-auto flex flex-wrap items-center gap-1">
          {action}
          <Button variant="outline" size="sm" className="gap-1.5" onClick={onClearCounts}>
            <RotateCcw aria-hidden="true" className="size-4" />
            {t("ServerMonitor_ClearCounts")}
          </Button>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {cards.map((card) => (
          <div key={card.labelKey} className="rounded-md bg-muted/50 px-3 py-2">
            <p className="text-xs text-muted-foreground">{t(card.labelKey)}</p>
            <p
              className={cn(
                "text-2xl font-semibold tabular-nums",
                card.alarm && "text-[var(--conn-critical)]",
              )}
            >
              {card.value}
            </p>
          </div>
        ))}
      </div>
    </section>
  );
}
