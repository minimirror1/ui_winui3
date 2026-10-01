import { useTranslation } from "react-i18next";
import { save } from "@tauri-apps/plugin-dialog";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { trafficExportLog } from "@/ipc/diagnostics";
import { useSerialMonitorStore, type TrafficFilter } from "@/stores/serialMonitorStore";
import type { SerialTrafficEntryDto } from "@/ipc/SerialTrafficEntryDto";
import { buildExportText, EXPORT_FILE_NAME, type MonitorTab } from "./export";

/** `SerialMonitorWindowHost` created one window and reused it; the label is what makes that work. */
const DETACHED_WINDOW_LABEL = "serial-monitor";

const FILTER_OPTIONS: { value: TrafficFilter; labelKey: string }[] = [
  { value: "all", labelKey: "SerialMonitor_Filter_All" },
  { value: "tx", labelKey: "SerialMonitor_Filter_Tx" },
  { value: "rx", labelKey: "SerialMonitor_Filter_Rx" },
];

/**
 * Port of the toolbar (`SerialMonitorPage.xaml:17-76`) and the commands behind it
 * (`SerialMonitorViewModel.cs:494-651`).
 *
 * The HWND the C# save picker needed (`SaveToFileAsync(nint windowHandle)`) is gone —
 * `tauri-plugin-dialog` owns the parent window itself. Writing the file goes through
 * `traffic_export_log` rather than the `fs` plugin so no filesystem scope has to be widened to
 * cover wherever the user points the picker.
 */
export function Toolbar({
  tab,
  exportItems,
}: {
  tab: MonitorTab;
  exportItems: SerialTrafficEntryDto[];
}) {
  const { t } = useTranslation();
  const isPaused = useSerialMonitorStore((state) => state.isPaused);
  const isAutoScroll = useSerialMonitorStore((state) => state.isAutoScroll);
  const isDemoEnabled = useSerialMonitorStore((state) => state.isDemoEnabled);
  const filter = useSerialMonitorStore((state) => state.filter);
  const searchText = useSerialMonitorStore((state) => state.searchText);
  const togglePause = useSerialMonitorStore((state) => state.togglePause);
  const clear = useSerialMonitorStore((state) => state.clear);
  const setAutoScroll = useSerialMonitorStore((state) => state.setAutoScroll);
  const setFilter = useSerialMonitorStore((state) => state.setFilter);
  const setSearchText = useSerialMonitorStore((state) => state.setSearchText);
  const setDemoEnabled = useSerialMonitorStore((state) => state.setDemoEnabled);
  const findNext = useSerialMonitorStore((state) => state.findNext);
  const findPrevious = useSerialMonitorStore((state) => state.findPrevious);

  const copyAll = () => {
    void writeText(buildExportText(tab, exportItems)).catch(() => undefined);
  };

  const saveToFile = async () => {
    const path = await save({
      defaultPath: `${EXPORT_FILE_NAME[tab]}.log`,
      filters: [{ name: "Log", extensions: ["log", "txt"] }],
    });
    if (path === null) {
      return;
    }
    await trafficExportLog(path, `${buildExportText(tab, exportItems)}\n`);
  };

  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button variant="outline" onClick={togglePause}>
        {t(isPaused ? "SerialMonitor_Resume" : "SerialMonitor_Pause")}
      </Button>
      <Button variant="outline" onClick={() => void clear().catch(() => undefined)}>
        {t("SerialMonitor_Clear")}
      </Button>

      <label className="flex items-center gap-2 text-sm">
        {t("SerialMonitor_Filter")}
        <Select
          value={filter}
          onChange={(event) => setFilter(event.target.value as TrafficFilter)}
          aria-label={t("SerialMonitor_Filter")}
        >
          {FILTER_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {t(option.labelKey)}
            </option>
          ))}
        </Select>
      </label>

      <label className="flex items-center gap-2 text-sm">
        <Switch checked={isAutoScroll} onCheckedChange={setAutoScroll} />
        {t(isAutoScroll ? "SerialMonitor_AutoScroll_On" : "SerialMonitor_AutoScroll_Off")}
      </label>

      <label className="flex items-center gap-2 text-sm">
        <Switch
          checked={isDemoEnabled}
          onCheckedChange={(enabled) => void setDemoEnabled(enabled).catch(() => undefined)}
        />
        {t(isDemoEnabled ? "SerialMonitor_Demo_On" : "SerialMonitor_Demo_Off")}
      </label>

      <div className="ml-auto flex items-center gap-2">
        <Input
          className="w-60"
          placeholder={t("SerialMonitor_Search")}
          aria-label={t("SerialMonitor_Search")}
          value={searchText}
          onChange={(event) => setSearchText(event.target.value)}
        />
        <Button variant="outline" onClick={findPrevious}>
          {t("SerialMonitor_Prev")}
        </Button>
        <Button variant="outline" onClick={findNext}>
          {t("SerialMonitor_Next")}
        </Button>
        <Button variant="outline" onClick={copyAll}>
          {t("SerialMonitor_CopyAll")}
        </Button>
        <Button variant="outline" onClick={() => void saveToFile().catch(() => undefined)}>
          {t("SerialMonitor_Save")}
        </Button>
        <Button
          variant="outline"
          onClick={() => void openDetachedMonitor(t("SerialMonitor_Title")).catch(() => undefined)}
        >
          {t("SerialMonitor_OpenWindow")}
        </Button>
      </div>
    </div>
  );
}

/**
 * `SerialMonitorWindowHost.Show()` — focus the existing monitor window, or create it.
 *
 * The detached window loads `#/serial-monitor/window`, the shell-free variant of this route, and
 * rebuilds its state from the Rust ring buffer like any other viewer. That is R9's escape hatch
 * (`docs/migration-plan.md`): the two webviews share no Zustand store, so Rust has to be the single
 * source of truth — which it already is here.
 */
async function openDetachedMonitor(title: string): Promise<void> {
  const existing = await WebviewWindow.getByLabel(DETACHED_WINDOW_LABEL);
  if (existing !== null) {
    await existing.setFocus();
    return;
  }

  new WebviewWindow(DETACHED_WINDOW_LABEL, {
    url: "index.html#/serial-monitor/window",
    title,
    width: 1100,
    height: 720,
  });
}
