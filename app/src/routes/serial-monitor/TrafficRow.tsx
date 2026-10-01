import { cn } from "@/lib/cn";
import {
  directionArrow,
  directionColorClass,
  timestampText,
} from "@/lib/serialTraffic";
import type { SerialTrafficEntryDto } from "@/ipc/SerialTrafficEntryDto";

/** Height every traffic row is laid out at, in px. The virtualizer needs it up front. */
export const TRAFFIC_ROW_HEIGHT = 18;

/**
 * Port of the `ItemsRepeater.ItemTemplate` shared by the Serial and COM Raw tabs
 * (`SerialMonitorPage.xaml:96-127`): a 86px timestamp, a 14px direction arrow coloured by
 * direction, then the line itself in the plain foreground colour — the arrow carries the colour,
 * the payload stays readable (`SerialMonitorImproveTests` task 3 pinned exactly that).
 */
export function TrafficRow({ entry }: { entry: SerialTrafficEntryDto }) {
  return (
    <div
      className="flex items-center gap-2 font-mono text-xs"
      style={{ height: TRAFFIC_ROW_HEIGHT }}
    >
      <span className="w-[86px] shrink-0 text-[hsl(var(--muted-foreground))]">
        {timestampText(entry.timestampMs)}
      </span>
      <span
        className={cn("w-[14px] shrink-0 font-semibold", directionColorClass(entry.direction))}
      >
        {directionArrow(entry.direction)}
      </span>
      <span className="truncate whitespace-pre">{entry.line}</span>
    </div>
  );
}
