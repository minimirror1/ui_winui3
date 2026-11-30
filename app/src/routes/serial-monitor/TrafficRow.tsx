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
 *
 * WinUI's `ItemsRepeater` had no selection at all; `selected`/`onSelect` exist only to feed
 * `CopySelected` (`SerialMonitorViewModel.cs:555-581`), which the reference command supports but
 * whose XAML never wires up. When `onSelect` is omitted the row stays the plain `<div>` it always
 * was. The selected row — also where find-next lands — takes the --primary-subtle tint (TX/RX arrows
 * keep >= 4.5:1 on it, `theme-contrast.test.ts`); the zebra band comes from `TrafficList`.
 */
export function TrafficRow({
  entry,
  selected,
  onSelect,
}: {
  entry: SerialTrafficEntryDto;
  selected?: boolean;
  onSelect?: (seq: number) => void;
}) {
  const content = (
    <>
      <span className="w-[86px] shrink-0 whitespace-nowrap tabular-nums text-muted-foreground">
        {timestampText(entry.timestampMs)}
      </span>
      <span
        className={cn("w-[14px] shrink-0 font-semibold", directionColorClass(entry.direction))}
      >
        {directionArrow(entry.direction)}
      </span>
      <span className="truncate whitespace-pre">{entry.line}</span>
    </>
  );

  if (onSelect !== undefined) {
    return (
      <button
        type="button"
        aria-pressed={selected}
        onClick={() => onSelect(entry.seq)}
        className={cn(
          "flex w-full items-center gap-2 px-2 font-mono text-xs text-left",
          selected ? "bg-primary-subtle" : "hover:bg-muted",
        )}
        style={{ height: TRAFFIC_ROW_HEIGHT }}
      >
        {content}
      </button>
    );
  }

  return (
    <div
      className="flex items-center gap-2 px-2 font-mono text-xs"
      style={{ height: TRAFFIC_ROW_HEIGHT }}
    >
      {content}
    </div>
  );
}
