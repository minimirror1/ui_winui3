import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import type { BackendTrafficCountsDto } from "@/ipc/BackendTrafficCountsDto";

/**
 * Port of the four count cards + "Clear counts" button (`ServerMonitorPage.xaml:41-127`). Clearing
 * resets only these four counters — the traffic log below is untouched
 * (`ClearCountsCommand_ResetsCountsWithoutClearingTrafficEntries`).
 */
export function CountCards({
  counts,
  onClearCounts,
}: {
  counts: BackendTrafficCountsDto;
  onClearCounts: () => void;
}) {
  const { t } = useTranslation();

  const cards: { labelKey: string; value: number }[] = [
    { labelKey: "ServerMonitor_Count_Request", value: counts.requestCount },
    { labelKey: "ServerMonitor_Count_Response", value: counts.responseCount },
    { labelKey: "ServerMonitor_Count_Error", value: counts.errorCount },
    { labelKey: "ServerMonitor_Count_Total", value: counts.totalCount },
  ];

  return (
    <div className="flex flex-wrap items-center gap-3">
      {cards.map((card) => (
        <div
          key={card.labelKey}
          className="rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--muted))] px-3 py-2"
        >
          <p className="text-xs text-[hsl(var(--muted-foreground))]">{t(card.labelKey)}</p>
          <p className="font-mono text-xl font-semibold">{card.value}</p>
        </div>
      ))}
      <Button variant="outline" onClick={onClearCounts} className="ml-auto">
        {t("ServerMonitor_ClearCounts")}
      </Button>
    </div>
  );
}
