import { useTranslation } from "react-i18next";
import { useServerMonitorStore } from "@/stores/serverMonitorStore";
import { CountCards } from "./CountCards";
import { StatusPanel } from "./StatusPanel";
import { Toolbar } from "./Toolbar";
import { TrafficList } from "./TrafficList";
import { useServerTrafficEvents } from "./useServerTrafficEvents";

/**
 * Port of `UI/Views/ServerMonitorPage.xaml` / `ServerMonitorViewModel.cs` — status grid, count
 * cards, and the traffic list with its toolbar. `ServerMonitorPageXamlTests` is XAML-structure only
 * and is not portable.
 */
export function ServerMonitorPage() {
  const { t } = useTranslation();
  useServerTrafficEvents();

  const status = useServerMonitorStore((state) => state.status);
  const counts = useServerMonitorStore((state) => state.counts);
  const entries = useServerMonitorStore((state) => state.entries);
  const selected = useServerMonitorStore((state) => state.selected);
  const clearCounts = useServerMonitorStore((state) => state.clearCounts);
  const toggleSelected = useServerMonitorStore((state) => state.toggleSelected);

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 p-4">
      <h1 className="text-lg font-semibold">{t("ServerMonitor_Title")}</h1>

      <StatusPanel status={status} />

      <CountCards counts={counts} onClearCounts={() => void clearCounts().catch(() => undefined)} />

      <div className="flex min-h-0 flex-1 flex-col gap-2">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-semibold">{t("ServerMonitor_Traffic_Title")}</h2>
        </div>
        <Toolbar />
        <TrafficList items={entries} selected={selected} onToggle={toggleSelected} />
      </div>
    </div>
  );
}
