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

/** The `decode_packets_hex` half of a packet export: `PacketItem.DecodedText` + `RawHex`. */
export interface PacketDetail {
  details: string;
  rawHex: string;
}

/**
 * Port of `CopyAll` / `SaveToFileAsync` / `BuildPacketExport` (`SerialMonitorViewModel.cs:540-651`).
 *
 * The Serial and COM Raw formats are byte-identical to the C# output: one `>[HH:mm:ss.fff]line` per
 * row, newline separated. The packet format carries the same full `key=value` detail block C# wrote
 * — here it comes from a single batched `decode_packets_hex` round trip for the whole exported list
 * (keyed by `entry.seq`) rather than one decode per row. When that call is unavailable (no Tauri
 * backend), `details` falls back to the decoder's one-line protocol summary already attached to the
 * entry, so an export is never silently empty.
 */
export function buildExportText(
  tab: MonitorTab,
  items: SerialTrafficEntryDto[],
  details?: ReadonlyMap<number, PacketDetail>,
): string {
  if (tab === "packets") {
    return items.map((entry) => formatPacketForExport(entry, details?.get(entry.seq))).join("\n\n");
  }
  return items.map(displayLine).join("\n");
}

export function formatPacketForExport(entry: SerialTrafficEntryDto, detail?: PacketDetail): string {
  return [
    packetSummaryLine(entry),
    detail?.details ?? entry.packet?.parseError ?? entry.packet?.summary ?? "",
    `Raw: ${detail?.rawHex ?? entry.line}`,
  ].join("\n");
}
