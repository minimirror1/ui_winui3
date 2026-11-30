import { useEffect, useRef, type ReactNode } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ListEmpty } from "@/components/ListEmpty";
import type { SerialTrafficEntryDto } from "@/ipc/SerialTrafficEntryDto";
import { cn } from "@/lib/cn";

/** The list's raised card (same surface as the toolbar and the other Slice 1–3 cards). */
const LIST_SURFACE = "h-full overflow-auto rounded-lg border border-border bg-card shadow-surface";

/**
 * Every other row gets a faint --muted band (half strength). Parity is the row's index, computed by the
 * virtualizer anyway, so the stripe costs one class per mounted row. The row's own hover / selected fill
 * paints over it. Text pairs are checked against full --muted, the worst case (`theme-contrast.test.ts`).
 */
export const ZEBRA = "bg-muted/50";

/** How many rows beyond the viewport stay mounted, so a fast scroll does not show blanks. */
const OVERSCAN = 20;

export interface TrafficListProps {
  items: SerialTrafficEntryDto[];
  rowHeight: number;
  /** `IsAutoScrollEnabled && !IsPaused` — the caller folds both in. */
  autoScroll: boolean;
  renderRow: (entry: SerialTrafficEntryDto) => ReactNode;
  emptyLabel: string;
  label: string;
  /**
   * Optional column header row. It sits on the card above the scroll area (the Slice 4 server
   * traffic table's layout), so it stays put while the rows scroll under it.
   */
  header?: ReactNode;
}

/**
 * Replaces `ScrollViewer` + `ItemsRepeater`/`ListView` with `@tanstack/react-virtual`.
 *
 * Virtualisation is not optional here: the buffer holds 10,000 rows (`MAX_ENTRIES`) and WinUI's
 * `ItemsRepeater` recycled them for free, so a plain `items.map()` would mount 10,000 DOM nodes and
 * re-lay them out on every 75ms flush (`docs/migration-plan.md` R5).
 *
 * Auto-scroll is `SerialMonitorPage.xaml.cs`'s `ChangeView(null, ScrollableHeight, null)`: pinning
 * `scrollTop` to `scrollHeight` after the row count changes. The C# version had to hop through
 * `DispatcherQueue.TryEnqueue` to run after layout; an effect already runs after commit.
 */
export function TrafficList({
  items,
  rowHeight,
  autoScroll,
  renderRow,
  emptyLabel,
  label,
  header,
}: TrafficListProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowHeight,
    overscan: OVERSCAN,
    getItemKey: (index) => items[index].seq,
  });

  useEffect(() => {
    const element = scrollRef.current;
    if (!autoScroll || element === null) {
      return;
    }
    element.scrollTop = element.scrollHeight;
  }, [autoScroll, items.length]);

  // With a header the card moves to a wrapper and the log becomes the plain scroll area inside it.
  const logSurface = header === undefined ? LIST_SURFACE : "min-h-0 flex-1 overflow-auto";

  const log =
    items.length === 0 ? (
      <div className={cn(logSurface, "p-3")} aria-label={label} role="log">
        <ListEmpty label={emptyLabel} />
      </div>
    ) : (
      <div ref={scrollRef} className={cn(logSurface, "py-1")} aria-label={label} role="log">
        <div className="relative" style={{ height: virtualizer.getTotalSize() }}>
          {virtualizer.getVirtualItems().map((row) => (
            <div
              key={row.key}
              className={cn("absolute left-0 top-0 w-full", row.index % 2 === 1 && ZEBRA)}
              style={{ transform: `translateY(${row.start}px)` }}
            >
              {renderRow(items[row.index])}
            </div>
          ))}
        </div>
      </div>
    );

  if (header === undefined) {
    return log;
  }

  return (
    <div className="flex h-full flex-col overflow-hidden rounded-lg border border-border bg-card shadow-surface">
      {header}
      {log}
    </div>
  );
}
