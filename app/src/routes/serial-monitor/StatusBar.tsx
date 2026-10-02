import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { useSerialMonitorStore } from "@/stores/serialMonitorStore";

/**
 * Port of the status bar (`SerialMonitorPage.xaml:277-337`) — TX / RX / Total counters plus the
 * LIVE or paused badge.
 *
 * Two deviations. The C# bar opened "카운터 초기화" from a right-click `ContextFlyout`, which is
 * undiscoverable in a browser context, so it is a visible button here. And the hardcoded green
 * "연결됨" dot is dropped rather than ported: it was static XAML text bound to nothing, so it read
 * "connected" with no port open. Real connection state belongs to the connection store
 * (`docs/migration-status.md`, "연결 상태 버튼 + 포트 Flyout").
 */
export function StatusBar() {
  const { t } = useTranslation();
  const counts = useSerialMonitorStore((state) => state.counts);
  const isPaused = useSerialMonitorStore((state) => state.isPaused);
  const clearCounts = useSerialMonitorStore((state) => state.clearCounts);

  return (
    <div className="flex items-center gap-4 border-t border-[hsl(var(--border))] px-1 pt-2 text-xs">
      <div className="flex items-center gap-4 font-mono text-[hsl(var(--muted-foreground))]">
        <span>
          TX <span className="font-semibold text-[hsl(var(--foreground))]">{counts.tx}</span>
        </span>
        <span>
          RX <span className="font-semibold text-[hsl(var(--foreground))]">{counts.rx}</span>
        </span>
        <span>
          Total <span className="font-semibold text-[hsl(var(--foreground))]">{counts.total}</span>
        </span>
      </div>

      <Button
        variant="ghost"
        className="h-6 px-2 text-xs"
        onClick={() => void clearCounts().catch(() => undefined)}
      >
        {t("SerialMonitor_ClearCounts")}
      </Button>

      {isPaused ? (
        <span className="font-semibold text-[hsl(var(--primary))]">
          ● {t("SerialMonitor_PausedBadge")}
        </span>
      ) : (
        <span className="flex items-center gap-1.5 font-semibold text-[var(--conn-success-fg)]">
          <span className="h-1.5 w-1.5 rounded-full bg-[var(--conn-success-fg)]" />
          {t("SerialMonitor_Live")}
        </span>
      )}
    </div>
  );
}
