import type { TFunction } from "i18next";
import type { SerialTrafficEntryDto } from "@/ipc/SerialTrafficEntryDto";
import type { TrafficDirectionDto } from "@/ipc/TrafficDirectionDto";

/**
 * Port of `Core/Models/SerialTrafficEntry.cs`'s display projections and
 * `UI/Converters/SerialDirectionToBrushConverter.cs`.
 *
 * The C# record computed `Prefix` / `TimestampText` / `DirectionArrow` / `DisplayLine` as
 * properties; the Rust tap sends only the raw fields, so the formatting lives here — which it had
 * to anyway, since the timestamp has to be rendered in the viewer's local time.
 *
 * The converter's four `SolidColorBrush` constants became the `--serial-tx` / `--serial-rx` CSS
 * tokens in `app.css` (`docs/architecture.md` §1.2 rule 2): TX blue, RX green, one pair per theme.
 * `AppThemeHelper.IsLightTheme()` branching disappears with them — the `.dark` class picks.
 */

/** `SerialTrafficEntry.DirectionArrow`. */
export function directionArrow(direction: TrafficDirectionDto): string {
  return direction === "tx" ? "↑" : "↓";
}

/** `SerialTrafficEntry.Prefix`. */
export function directionPrefix(direction: TrafficDirectionDto): string {
  return direction === "tx" ? ">" : "<";
}

/** `SerialDirectionToBrushConverter.Convert` — TX blue / RX green, theme-aware via the token. */
export function directionColorClass(direction: TrafficDirectionDto): string {
  return direction === "tx"
    ? "text-serial-tx"
    : "text-serial-rx";
}

/** `SerialTrafficEntry.TimestampText` — `HH:mm:ss.fff` in local time. */
export function timestampText(timestampMs: number): string {
  const at = new Date(timestampMs);
  const pad = (value: number, width = 2) => String(value).padStart(width, "0");
  return `${pad(at.getHours())}:${pad(at.getMinutes())}:${pad(at.getSeconds())}.${pad(at.getMilliseconds(), 3)}`;
}

/** `SerialTrafficEntry.DisplayLine` — `>[09:15:00.828]7E 00 10`. The export format depends on it. */
export function displayLine(entry: SerialTrafficEntryDto): string {
  return `${directionPrefix(entry.direction)}[${timestampText(entry.timestampMs)}]${entry.line}`;
}

/**
 * A packet's command as the Packets tab shows it. Command names stay as the decoder words them,
 * except a `CMD_UNSUPPORTED` answer — `Unsupported(0x24)` in `packet_decoder.rs` — which reads as
 * "지원하지 않는 CMD (0x24)" in the UI language.
 */
export function packetCommandText(command: string, t: TFunction): string {
  const refused = /^Unsupported\((0x[0-9A-F]{2})\)$/.exec(command);
  return refused ? t("SerialMonitor_Packet_UnsupportedCmd", { cmd: refused[1] }) : command;
}

/**
 * `PacketItem.Summary` — the Packets tab's list row. Blank command/status render as `-`, as they
 * did in C#, so the columns stay aligned for frames that never got far enough to name one.
 */
export function packetSummaryLine(entry: SerialTrafficEntryDto): string {
  const packet = entry.packet;
  const prefix = directionPrefix(entry.direction);
  const time = timestampText(entry.timestampMs);
  const command = packet?.command?.trim() ? packet.command : "-";
  const src = packet ? String(packet.srcId) : "-";
  const tar = packet ? String(packet.tarId) : "-";
  const status = packet?.status?.trim() ? packet.status : "-";
  return `${prefix}[${time}] cmd=${command} src=${src} tar=${tar} status=${status}`;
}
