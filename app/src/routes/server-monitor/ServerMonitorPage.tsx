import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import { useServerMonitorStore } from "@/stores/serverMonitorStore";
import { CountCards } from "./CountCards";
import { Toolbar } from "./Toolbar";
import { TrafficList } from "./TrafficList";
import { useServerTrafficEvents } from "./useServerTrafficEvents";

/**
 * Port of `UI/Views/ServerMonitorPage.xaml` / `ServerMonitorViewModel.cs` — count cards and the
 * traffic list with its toolbar. `ServerMonitorPageXamlTests` is XAML-structure only and is not
 * portable. `StatusPanel` and the connection test both moved to Diagnostics › 연결 상태 in §A3 (one
 * place, see `ConnectionStatusTab`); this tab links there instead of duplicating them.
 *
 * Slice 4: no page heading of its own — the Diagnostics tab already names it — just two raised cards:
 * counters (title, link, reset, stat row) and the traffic table (title + export group, sticky column
 * header).
 */
export function ServerMonitorPage() {
  const { t } = useTranslation();
  useServerTrafficEvents();

  const counts = useServerMonitorStore((state) => state.counts);
  const entries = useServerMonitorStore((state) => state.entries);
  const selected = useServerMonitorStore((state) => state.selected);
  const clearCounts = useServerMonitorStore((state) => state.clearCounts);
  const toggleSelected = useServerMonitorStore((state) => state.toggleSelected);

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      <CountCards
        counts={counts}
        onClearCounts={() => void clearCounts().catch(() => undefined)}
        action={
          <Link
            to="/diagnostics/status"
            className="inline-flex h-8 items-center gap-1 rounded-md px-2 text-xs font-medium text-primary underline-offset-2 hover:bg-muted hover:underline"
          >
            {t("ServerMonitor_ConnectionTestLink")}
            <ArrowRight aria-hidden="true" className="size-3.5" />
          </Link>
        }
      />

      <section className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-border bg-card shadow-surface">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2">
          <h2 className="text-sm font-semibold">{t("ServerMonitor_Traffic_Title")}</h2>
          <Toolbar />
        </div>
        <TrafficList items={entries} selected={selected} onToggle={toggleSelected} />
      </section>
    </div>
  );
}
