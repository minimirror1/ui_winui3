import { useTranslation } from "react-i18next";
import { save } from "@tauri-apps/plugin-dialog";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { Button } from "@/components/ui/button";
import { trafficExportLog } from "@/ipc/diagnostics";
import { trafficBackendDemoRecord } from "@/ipc/serverMonitor";
import { useServerMonitorStore } from "@/stores/serverMonitorStore";
import { EXPORT_FILE_NAME, formatTrafficEntries } from "./export";

/**
 * Port of the traffic-list toolbar (`ServerMonitorPage.xaml:140-148`,
 * `ServerMonitorPage.xaml.cs:65-86`): Copy all / Copy selected over the clipboard. Save-to-file is
 * an addition beyond the WinUI minimum, reusing `traffic_export_log` the same way the serial
 * monitor's toolbar does, so no `fs` scope has to widen for an arbitrary user-chosen path. The demo
 * button is new — a one-shot `traffic_backend_demo_record` call so the page has something to show
 * with no reachable backend, same honesty policy as the serial monitor's demo toggle (it never
 * claims a real HTTP exchange happened).
 */
export function Toolbar() {
  const { t } = useTranslation();
  const entries = useServerMonitorStore((state) => state.entries);
  const selected = useServerMonitorStore((state) => state.selected);

  const copyAll = () => {
    void writeText(formatTrafficEntries(entries)).catch(() => undefined);
  };

  const copySelected = () => {
    const rows = entries.filter((_, index) => selected.has(index));
    void writeText(formatTrafficEntries(rows)).catch(() => undefined);
  };

  const saveToFile = async () => {
    const path = await save({
      defaultPath: `${EXPORT_FILE_NAME}.tsv`,
      filters: [{ name: "TSV", extensions: ["tsv", "txt"] }],
    });
    if (path === null) {
      return;
    }
    await trafficExportLog(path, formatTrafficEntries(entries));
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button variant="outline" onClick={copyAll}>
        {t("ServerMonitor_CopyAll")}
      </Button>
      <Button variant="outline" onClick={copySelected} disabled={selected.size === 0}>
        {t("ServerMonitor_CopySelected")}
      </Button>
      <Button variant="outline" onClick={() => void saveToFile().catch(() => undefined)}>
        {t("ServerMonitor_Save")}
      </Button>
      <Button
        variant="outline"
        className="ml-auto"
        onClick={() => void trafficBackendDemoRecord().catch(() => undefined)}
      >
        {t("ServerMonitor_Demo")}
      </Button>
    </div>
  );
}
