import { useTranslation } from "react-i18next";
import { cn } from "@/lib/cn";
import {
  directionArrow,
  directionColorClass,
  packetCommandText,
  packetSummaryLine,
  timestampText,
} from "@/lib/serialTraffic";
import type { SerialTrafficEntryDto } from "@/ipc/SerialTrafficEntryDto";

/** Height every packet row is laid out at, in px. */
export const PACKET_ROW_HEIGHT = 20;

/**
 * Column widths shared by the header row and every packet row, so the two line up (the Slice 4
 * server traffic table's approach). Command takes the slack and truncates; ids and status are fixed.
 */
export const PACKET_COLUMN_CLASS = {
  direction: "w-[14px] shrink-0 text-center",
  time: "w-[84px] shrink-0",
  command: "min-w-0 flex-1",
  src: "w-[32px] shrink-0 text-right",
  tar: "w-[32px] shrink-0 text-right",
  status: "w-[56px] shrink-0",
} as const;

/** Row/header padding and gap; both must match for the columns to align. */
export const PACKET_ROW_LAYOUT = "flex w-full items-center gap-2 px-2";

/**
 * Port of the Packets tab's `ListView.ItemTemplate` (`SerialMonitorPage.xaml:184-194`), which bound
 * `PacketItem.Summary` as one string. The row now lays the same fields out as columns — direction
 * arrow (TX/RX colour, the word for screen readers), time, command, src, tar, status — so a long
 * command no longer pushes the status off the end. The full summary line (`packetSummaryLine`, also
 * the export format) stays on the row as its tooltip.
 *
 * A frame that failed to decode keeps its `⚠` (with the parse error as tooltip) and the error colour
 * on the command, so the parse-error count in the filter bar is traceable to actual rows.
 */
export function PacketRow({
  entry,
  selected,
  onSelect,
}: {
  entry: SerialTrafficEntryDto;
  selected: boolean;
  onSelect: (seq: number) => void;
}) {
  const { t } = useTranslation();
  const packet = entry.packet;
  const parseError = packet?.parseError ?? null;
  const command = packet?.command?.trim() ? packetCommandText(packet.command, t) : "-";
  const status = packet?.status?.trim() ? packet.status : null;

  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={() => onSelect(entry.seq)}
      title={packetSummaryLine(entry)}
      style={{ height: PACKET_ROW_HEIGHT }}
      className={cn(
        PACKET_ROW_LAYOUT,
        "text-left font-mono text-xs tabular-nums",
        selected ? "bg-primary-subtle" : "hover:bg-muted",
      )}
    >
      <span
        className={cn(
          PACKET_COLUMN_CLASS.direction,
          "font-semibold",
          directionColorClass(entry.direction),
        )}
      >
        <span aria-hidden="true">{directionArrow(entry.direction)}</span>
        <span className="sr-only">
          {t(entry.direction === "tx" ? "SerialMonitor_Filter_Tx" : "SerialMonitor_Filter_Rx")}
        </span>
      </span>
      <span className={cn(PACKET_COLUMN_CLASS.time, "whitespace-nowrap tabular-nums text-muted-foreground")}>
        {timestampText(entry.timestampMs)}
      </span>
      <span className={cn(PACKET_COLUMN_CLASS.command, "flex items-center gap-1")}>
        {parseError !== null && (
          <span className="shrink-0 text-[var(--conn-critical)]" title={parseError}>
            ⚠
          </span>
        )}
        <span
          className={cn("truncate", parseError !== null && "text-[var(--conn-critical)]")}
          title={command}
        >
          {command}
        </span>
      </span>
      <span className={PACKET_COLUMN_CLASS.src}>{packet ? packet.srcId : "-"}</span>
      <span className={PACKET_COLUMN_CLASS.tar}>{packet ? packet.tarId : "-"}</span>
      <span
        className={cn(
          PACKET_COLUMN_CLASS.status,
          "truncate",
          status === null
            ? "text-muted-foreground"
            : isErrorStatus(status) && "font-semibold text-[var(--conn-critical)]",
        )}
        title={status ?? undefined}
      >
        {status ?? "-"}
      </span>
    </button>
  );
}

/** `ResponseStatus.Error` (wire name `Error`, the 상태 filter's "error" option); case-insensitive. */
function isErrorStatus(status: string): boolean {
  return status.toLowerCase() === "error";
}

/** The sticky column header above the packet rows, on the list card. */
export function PacketHeader() {
  const { t } = useTranslation();
  const columns: { labelKey: string; className: string }[] = [
    { labelKey: "SerialMonitor_Packet_Column_Direction", className: PACKET_COLUMN_CLASS.direction },
    { labelKey: "SerialMonitor_Packet_Column_Time", className: PACKET_COLUMN_CLASS.time },
    { labelKey: "SerialMonitor_Packet_Column_Command", className: PACKET_COLUMN_CLASS.command },
    { labelKey: "SerialMonitor_Packet_Column_Src", className: PACKET_COLUMN_CLASS.src },
    { labelKey: "SerialMonitor_Packet_Column_Tar", className: PACKET_COLUMN_CLASS.tar },
    { labelKey: "SerialMonitor_Packet_Column_Status", className: PACKET_COLUMN_CLASS.status },
  ];

  return (
    <div
      className={cn(
        PACKET_ROW_LAYOUT,
        "h-8 shrink-0 border-b border-border bg-muted/50 text-xs font-semibold text-muted-foreground",
      )}
    >
      {columns.map((column, index) => (
        <span key={column.labelKey} className={cn(column.className, "truncate whitespace-nowrap")}>
          {/* The arrow column is 14px wide: its name is for screen readers only. */}
          <span className={index === 0 ? "sr-only" : undefined}>{t(column.labelKey)}</span>
        </span>
      ))}
    </div>
  );
}
