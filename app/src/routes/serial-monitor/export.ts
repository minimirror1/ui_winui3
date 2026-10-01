import { displayLine, packetSummaryLine } from "@/lib/serialTraffic";
import type { SerialTrafficEntryDto } from "@/ipc/SerialTrafficEntryDto";

/** Which tab the toolbar's Copy all / Save act on — `SerialMonitorViewModel.SelectedTabIndex`. */
export type MonitorTab = "serial" | "packets" | "comraw";

/** `picker.SuggestedFileName` per tab. */
export const EXPORT_FILE_NAME: Record<MonitorTab, string> = {
  serial: "serial-monitor",
  packets: "serial-packet-monitor",
  comraw: "com-raw-monitor",
};

/**
 * Port of `CopyAll` / `SaveToFileAsync` / `BuildPacketExport` (`SerialMonitorViewModel.cs:540-651`).
 *
 * The Serial and COM Raw formats are byte-identical to the C# output: one `>[HH:mm:ss.fff]line` per
 * row, newline separated. The packet format drops one line — C# wrote the full `key=value` detail
 * block per packet, which here lives behind `decode_packet_hex` and is fetched for the selected row
 * only, so exporting it would mean one IPC round trip per row. What is written instead is the row
 * summary, the decoder's one-line protocol summary, and the raw hex (see `docs/migration-status.md`).
 */
export function buildExportText(tab: MonitorTab, items: SerialTrafficEntryDto[]): string {
  if (tab === "packets") {
    return items.map(formatPacketForExport).join("\n\n");
  }
  return items.map(displayLine).join("\n");
}

function formatPacketForExport(entry: SerialTrafficEntryDto): string {
  return [
    packetSummaryLine(entry),
    entry.packet?.parseError ?? entry.packet?.summary ?? "",
    `Raw: ${entry.line}`,
  ].join("\n");
}
