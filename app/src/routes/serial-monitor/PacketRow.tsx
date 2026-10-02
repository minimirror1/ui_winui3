import { cn } from "@/lib/cn";
import { directionColorClass, packetSummaryLine } from "@/lib/serialTraffic";
import type { SerialTrafficEntryDto } from "@/ipc/SerialTrafficEntryDto";

/** Height every packet row is laid out at, in px. */
export const PACKET_ROW_HEIGHT = 20;

/**
 * Port of the Packets tab's `ListView.ItemTemplate` (`SerialMonitorPage.xaml:184-194`), which bound
 * `PacketItem.Summary` and nothing else.
 *
 * Two additions: the row is coloured by traffic direction (the C# list view was monochrome — only
 * the Serial tab coloured its arrow), and a frame that failed to decode gets a `⚠` and the error
 * colour, so the parse-error count in the filter bar is traceable to actual rows.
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
  const parseError = entry.packet?.parseError ?? null;

  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={() => onSelect(entry.seq)}
      style={{ height: PACKET_ROW_HEIGHT }}
      className={cn(
        "flex w-full items-center gap-1 rounded px-1 text-left font-mono text-xs",
        selected ? "bg-[hsl(var(--muted))]" : "hover:bg-[hsl(var(--muted))]",
      )}
    >
      {parseError !== null && (
        <span className="shrink-0 text-[var(--conn-critical)]" title={parseError}>
          ⚠
        </span>
      )}
      <span
        className={cn(
          "truncate",
          parseError !== null
            ? "text-[var(--conn-critical)]"
            : directionColorClass(entry.direction),
        )}
      >
        {packetSummaryLine(entry)}
      </span>
    </button>
  );
}
