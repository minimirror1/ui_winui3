import { useTranslation } from "react-i18next";
import { save } from "@tauri-apps/plugin-dialog";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { Copy, Download, TextSelect } from "lucide-react";
import { Button } from "@/components/ui/button";
import { trafficExportLog } from "@/ipc/diagnostics";
import { useServerMonitorStore } from "@/stores/serverMonitorStore";
import { EXPORT_FILE_NAME, formatTrafficEntries } from "./export";

/**
 * Port of the traffic-list toolbar (`ServerMonitorPage.xaml:140-148`,
 * `ServerMonitorPage.xaml.cs:65-86`): Copy all / Copy selected over the clipboard. Save-to-file is
 * an addition beyond the WinUI minimum, reusing `traffic_export_log` the same way the serial
 * monitor's toolbar does, so no `fs` scope has to widen for an arbitrary user-chosen path. Styled
 * and labelled like the serial monitor's export group (ghost, icon + label, "내보내기").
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
    <div
      role="group"
      aria-label={t("SerialMonitor_Group_Export")}
      className="flex flex-wrap items-center gap-1"
    >
      <Button variant="ghost" size="sm" className="gap-1.5" onClick={copyAll}>
        <Copy aria-hidden="true" className="size-4" />
        {t("ServerMonitor_CopyAll")}
      </Button>
      <Button
        variant="ghost"
        size="sm"
        className="gap-1.5"
        onClick={copySelected}
        disabled={selected.size === 0}
      >
        <TextSelect aria-hidden="true" className="size-4" />
        {t("ServerMonitor_CopySelected")}
      </Button>
      <Button
        variant="ghost"
        size="sm"
        className="gap-1.5"
        onClick={() => void saveToFile().catch(() => undefined)}
      >
        <Download aria-hidden="true" className="size-4" />
        {t("ServerMonitor_Save")}
      </Button>
    </div>
  );
}
