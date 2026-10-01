import { cn } from "@/lib/cn";
import { durationText, statusCodeText, timestampText } from "@/lib/backendTraffic";
import type { BackendTrafficEntryDto } from "@/ipc/BackendTrafficEntryDto";

/** Height every traffic row is laid out at, in px. The virtualizer needs it up front. */
export const TRAFFIC_ROW_HEIGHT = 24;

/**
 * Port of the `ListView.ItemTemplate` row (`ServerMonitorPage.xaml:154-176`): Time / Phase / Method
 * / Path / Status / Duration / Message, fixed-width columns except Path (grows) and Message
 * (trims).
 */
export function TrafficRow({
  entry,
  selected,
  onToggle,
}: {
  entry: BackendTrafficEntryDto;
  selected: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={selected}
      className={cn(
        "flex w-full items-center gap-3 px-1 text-left font-mono text-xs",
        selected && "bg-[hsl(var(--muted))]",
      )}
      style={{ height: TRAFFIC_ROW_HEIGHT }}
    >
      <span className="w-[92px] shrink-0 text-[hsl(var(--muted-foreground))]">
        {timestampText(entry.timestampMs)}
      </span>
      <span className="w-[76px] shrink-0">{entry.phase}</span>
      <span className="w-[64px] shrink-0">{entry.method}</span>
      <span className="min-w-0 flex-1 truncate">{entry.path}</span>
      <span className="w-[56px] shrink-0 text-right">{statusCodeText(entry.statusCode)}</span>
      <span className="w-[72px] shrink-0 text-right">{durationText(entry.durationMs)}</span>
      <span className="w-[200px] shrink-0 truncate text-[hsl(var(--muted-foreground))]">
        {entry.message}
      </span>
    </button>
  );
}
