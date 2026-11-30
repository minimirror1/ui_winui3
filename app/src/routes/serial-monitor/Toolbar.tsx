import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { save } from "@tauri-apps/plugin-dialog";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";
import {
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  Eraser,
  ExternalLink,
  Pause,
  Play,
  Search,
  TextSelect,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { decodePacketsHex, trafficExportLog } from "@/ipc/diagnostics";
import { useSerialMonitorStore, type TrafficFilter } from "@/stores/serialMonitorStore";
import { useSerialMonitorHotkeys } from "./useSerialMonitorHotkeys";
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
 * One raised toolbar surface holding three `role="group"` clusters in reading order — capture
 * (pause, clear, auto-scroll), find (filter + a search field with previous/next attached), export
 * (copy, save, pop-out; pushed right, ghost because they are secondary). Every control is 32px tall.
 * Gaps separate the groups — no divider elements, which used to dangle at a line end once the row
 * wrapped — and each group wraps as a unit, so at 960px a group drops to its own line, never clips.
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
  const searchRef = useRef<HTMLInputElement>(null);
  useSerialMonitorHotkeys(searchRef);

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
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-border bg-card p-2 shadow-surface">
      <div
        role="group"
        aria-label={t("SerialMonitor_Group_Playback")}
        className="flex flex-wrap items-center gap-2"
      >
        <Button variant="outline" size="sm" className="gap-1.5" onClick={togglePause}>
          {isPaused ? <Play aria-hidden="true" className="size-4" /> : <Pause aria-hidden="true" className="size-4" />}
          {t(isPaused ? "SerialMonitor_Resume" : "SerialMonitor_Pause")}
        </Button>
        <Button
          variant="outline"
          size="sm"
          className="gap-1.5"
          onClick={() => void clear().catch(() => undefined)}
        >
          <Eraser aria-hidden="true" className="size-4" />
          {t("SerialMonitor_Clear")}
        </Button>

        <label className="flex shrink-0 items-center gap-2 whitespace-nowrap text-sm">
          <Switch checked={isAutoScroll} onCheckedChange={setAutoScroll} />
          {t(isAutoScroll ? "SerialMonitor_AutoScroll_On" : "SerialMonitor_AutoScroll_Off")}
        </label>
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
            className="h-8!"
          >
            {FILTER_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {t(option.labelKey)}
              </option>
            ))}
          </Select>
        </label>

        {/* Search box with previous / next attached: one bordered field, so the find controls read as
            one input group. The icon buttons keep "이전" / "다음" as their accessible names. */}
        <div className="flex h-8 items-center rounded-md border border-input-border">
          <Search aria-hidden="true" className="ml-2 size-4 shrink-0 text-muted-foreground" />
          <Input
            ref={searchRef}
            className="h-full! w-32 min-w-0 border-0!"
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
          <div className="flex items-center gap-0.5 self-stretch border-l border-border px-0.5">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t("SerialMonitor_Prev")}
              title={t("SerialMonitor_Prev")}
              onClick={findPrevious}
            >
              <ChevronUp aria-hidden="true" className="size-4" />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t("SerialMonitor_Next")}
              title={t("SerialMonitor_Next")}
              onClick={findNext}
            >
              <ChevronDown aria-hidden="true" className="size-4" />
            </Button>
          </div>
        </div>
      </div>

      <div
        role="group"
        aria-label={t("SerialMonitor_Group_Export")}
        className="ml-auto flex flex-wrap items-center gap-0.5"
      >
        <Button
          variant="ghost"
          size="sm"
          className="gap-1.5"
          disabled={selectedItems.length === 0}
          onClick={() => void copySelected().catch(() => undefined)}
        >
          <TextSelect aria-hidden="true" className="size-4" />
          {t("SerialMonitor_CopySelected")}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className="gap-1.5"
          onClick={() => void copyAll().catch(() => undefined)}
        >
          <Copy aria-hidden="true" className="size-4" />
          {t("SerialMonitor_CopyAll")}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className="gap-1.5"
          onClick={() => void saveToFile().catch(() => undefined)}
        >
          <Download aria-hidden="true" className="size-4" />
          {t("SerialMonitor_Save")}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className="gap-1.5"
          onClick={() => void openDetachedMonitor(t("SerialMonitor_Title")).catch(() => undefined)}
        >
          <ExternalLink aria-hidden="true" className="size-4" />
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
