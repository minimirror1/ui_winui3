import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/disclosure";
import { trafficBackendDemoRecord } from "@/ipc/serverMonitor";
import { useServerMonitorStore } from "@/stores/serverMonitorStore";
import { CountCards } from "./CountCards";
import { StatusPanel } from "./StatusPanel";
import { Toolbar } from "./Toolbar";
import { TrafficList } from "./TrafficList";
import { useServerTrafficEvents } from "./useServerTrafficEvents";

/**
 * Port of `UI/Views/ServerMonitorPage.xaml` / `ServerMonitorViewModel.cs` — status grid, count
 * cards, and the traffic list with its toolbar. `ServerMonitorPageXamlTests` is XAML-structure only
 * and is not portable. The connection test lives in 매장·서버 설정 only (one place, see
 * `BackendSettingsRoute`'s `ConnectionTestSection`); this page links there instead of duplicating
 * it.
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

      <div className="flex items-start justify-between gap-4">
        <StatusPanel status={status} />
        <Link to="/settings/backend" className="text-xs underline">
          {t("ServerMonitor_ConnectionTestLink")}
        </Link>
      </div>

      <CountCards counts={counts} onClearCounts={() => void clearCounts().catch(() => undefined)} />

      <div className="flex min-h-0 flex-1 flex-col gap-2">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-semibold">{t("ServerMonitor_Traffic_Title")}</h2>
        </div>
        <Toolbar />
        <TrafficList items={entries} selected={selected} onToggle={toggleSelected} />
      </div>

      <Disclosure summary={t("Settings_Advanced_Header")}>
        <div className="pt-3">
          <Button
            variant="outline"
            onClick={() => void trafficBackendDemoRecord().catch(() => undefined)}
          >
            {t("ServerMonitor_Demo")}
          </Button>
        </div>
      </Disclosure>
    </div>
  );
}
