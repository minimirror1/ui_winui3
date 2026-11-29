import { useTranslation } from "react-i18next";
import { save } from "@tauri-apps/plugin-dialog";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { decodePacketsHex, trafficExportLog } from "@/ipc/diagnostics";
import { useSerialMonitorStore, type TrafficFilter } from "@/stores/serialMonitorStore";
import type { SerialTrafficEntryDto } from "@/ipc/SerialTrafficEntryDto";
import { displayLine } from "@/lib/serialTraffic";
import {
  buildExportText,
  EXPORT_FILE_NAME,
  formatPacketForExport,
  type MonitorTab,
  type PacketDetail,
} from "./export";

/** `SerialMonitorWindowHost` created one window and reused it; the label is what makes that work. */
const DETACHED_WINDOW_LABEL = "serial-monitor";

const FILTER_OPTIONS: { value: TrafficFilter; labelKey: string }[] = [
  { value: "all", labelKey: "SerialMonitor_Filter_All" },
  { value: "tx", labelKey: "SerialMonitor_Filter_Tx" },
  { value: "rx", labelKey: "SerialMonitor_Filter_Rx" },
];

/**
 * One `decode_packets_hex` round trip for a whole list of packet rows, keyed by `seq` so callers
 * can look a row's detail block up after the fact. Returns `undefined` with no Tauri backend, so
 * `formatPacketForExport` falls back to the row summary instead of throwing.
 */
async function packetDetails(
  items: SerialTrafficEntryDto[],
): Promise<ReadonlyMap<number, PacketDetail> | undefined> {
  if (items.length === 0) return undefined;
  try {
    const decoded = await decodePacketsHex(items.map((entry) => entry.line));
    return new Map(
      items.map((entry, index) => [
        entry.seq,
        { details: decoded[index]?.details ?? "", rawHex: decoded[index]?.rawHex ?? entry.line },
      ]),
    );
  } catch {
    // No Tauri backend — `formatPacketForExport` falls back to the row summary.
    return undefined;
  }
}

/**
 * Port of the toolbar (`SerialMonitorPage.xaml:17-76`) and the commands behind it
 * (`SerialMonitorViewModel.cs:494-651`).
 *
 * The HWND the C# save picker needed (`SaveToFileAsync(nint windowHandle)`) is gone —
 * `tauri-plugin-dialog` owns the parent window itself. Writing the file goes through
 * `traffic_export_log` rather than the `fs` plugin so no filesystem scope has to be widened to
 * cover wherever the user points the picker.
 *
 * The controls are grouped into three `role="group"` clusters — playback, export, view — each
 * with its own `aria-label` and its own flex container. Gaps separate them; there are no divider
 * elements, which used to dangle at a line end once the row wrapped. Playback and export share the
 * first row (export pushed right), view (filter + search) takes the second.
 */
export function Toolbar({
  tab,
  exportItems,
  selectedItems,
}: {
  tab: MonitorTab;
  exportItems: SerialTrafficEntryDto[];
  selectedItems: SerialTrafficEntryDto[];
}) {
  const { t } = useTranslation();
  const isPaused = useSerialMonitorStore((state) => state.isPaused);
  const isAutoScroll = useSerialMonitorStore((state) => state.isAutoScroll);
  const filter = useSerialMonitorStore((state) => state.filter);
  const searchText = useSerialMonitorStore((state) => state.searchText);
  const togglePause = useSerialMonitorStore((state) => state.togglePause);
  const clear = useSerialMonitorStore((state) => state.clear);
  const setAutoScroll = useSerialMonitorStore((state) => state.setAutoScroll);
  const setFilter = useSerialMonitorStore((state) => state.setFilter);
  const setSearchText = useSerialMonitorStore((state) => state.setSearchText);
  const findNext = useSerialMonitorStore((state) => state.findNext);
  const findPrevious = useSerialMonitorStore((state) => state.findPrevious);

  const copyAll = async () => {
    const details = tab === "packets" ? await packetDetails(exportItems) : undefined;
    await writeText(buildExportText(tab, exportItems, details));
  };

  const saveToFile = async () => {
    const path = await save({
      defaultPath: `${EXPORT_FILE_NAME[tab]}.log`,
      filters: [{ name: "Log", extensions: ["log", "txt"] }],
    });
    if (path === null) {
      return;
    }
    const details = tab === "packets" ? await packetDetails(exportItems) : undefined;
    await trafficExportLog(path, `${buildExportText(tab, exportItems, details)}\n`);
  };

  const copySelected = async () => {
    if (selectedItems.length === 0) return; // C#'s `if (lines.Count == 0) return;`
    let text: string;
    if (tab === "packets") {
      const details = await packetDetails(selectedItems);
      // Note: `CopySelected` joins with a single `\n` even for packets, unlike `BuildPacketExport`'s
      // blank-line-separated `\n\n` — that is the reference behaviour (`SerialMonitorViewModel.cs:578`),
      // reproduced here rather than "fixed".
      text = selectedItems
        .map((entry) => formatPacketForExport(entry, details?.get(entry.seq)))
        .join("\n");
    } else {
      text = selectedItems.map(displayLine).join("\n");
    }
    await writeText(text);
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <div
          role="group"
          aria-label={t("SerialMonitor_Group_Playback")}
          className="flex flex-wrap items-center gap-2"
        >
          <Button variant="outline" onClick={togglePause}>
            {t(isPaused ? "SerialMonitor_Resume" : "SerialMonitor_Pause")}
          </Button>
          <Button variant="outline" onClick={() => void clear().catch(() => undefined)}>
            {t("SerialMonitor_Clear")}
          </Button>

          <label className="flex shrink-0 items-center gap-2 whitespace-nowrap text-sm">
            <Switch checked={isAutoScroll} onCheckedChange={setAutoScroll} />
            {t(isAutoScroll ? "SerialMonitor_AutoScroll_On" : "SerialMonitor_AutoScroll_Off")}
          </label>
        </div>

        <div
          role="group"
          aria-label={t("SerialMonitor_Group_Export")}
          className="ml-auto flex flex-wrap items-center gap-2"
        >
          <Button
            variant="outline"
            disabled={selectedItems.length === 0}
            onClick={() => void copySelected().catch(() => undefined)}
          >
            {t("SerialMonitor_CopySelected")}
          </Button>
          <Button variant="outline" onClick={() => void copyAll().catch(() => undefined)}>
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

      <div
        role="group"
        aria-label={t("SerialMonitor_Group_View")}
        className="flex flex-wrap items-center gap-2"
      >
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

        <Input
          className="w-60"
          placeholder={t("SerialMonitor_Search")}
          aria-label={t("SerialMonitor_Search")}
          value={searchText}
          onChange={(event) => setSearchText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            if (event.shiftKey) {
              findPrevious();
            } else {
              findNext();
            }
          }}
        />
        <Button variant="outline" onClick={findPrevious}>
          {t("SerialMonitor_Prev")}
        </Button>
        <Button variant="outline" onClick={findNext}>
          {t("SerialMonitor_Next")}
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
