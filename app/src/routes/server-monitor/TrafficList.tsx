import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useVirtualizer } from "@tanstack/react-virtual";
import type { BackendTrafficEntryDto } from "@/ipc/BackendTrafficEntryDto";
import { cn } from "@/lib/cn";
import { ListEmpty } from "@/components/ListEmpty";
import { ZEBRA } from "@/routes/serial-monitor/TrafficList";
import { COLUMN_CLASS, TrafficRow, TRAFFIC_ROW_HEIGHT } from "./TrafficRow";

/** How many rows beyond the viewport stay mounted. The ring never exceeds 100 anyway. */
const OVERSCAN = 20;

/**
 * Port of the `ListView` (`ServerMonitorPage.xaml:150-177`) — virtualised for consistency with the
 * serial monitor, though the ring's 100-entry cap means this would be cheap unvirtualized too.
 *
 * Auto-scroll is `ScrollTrafficListToLastItemAfterLayout` (`ServerMonitorPage.xaml.cs:40-56`):
 * pinning `scrollTop` to `scrollHeight` whenever the row count changes. The C# version needed
 * `DispatcherQueue.TryEnqueue` to run after layout; an effect already runs after commit.
 */
export function TrafficList({
  items,
  selected,
  onToggle,
}: {
  items: BackendTrafficEntryDto[];
  selected: Set<number>;
  onToggle: (index: number) => void;
}) {
  const { t } = useTranslation();
  const scrollRef = useRef<HTMLDivElement>(null);
  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => TRAFFIC_ROW_HEIGHT,
    overscan: OVERSCAN,
  });

  useEffect(() => {
    const element = scrollRef.current;
    if (element === null) {
      return;
    }
    element.scrollTop = element.scrollHeight;
  }, [items.length]);

  const columns: { labelKey: string; className: string }[] = [
    { labelKey: "ServerMonitor_Column_Time", className: COLUMN_CLASS.time },
    { labelKey: "ServerMonitor_Column_Phase", className: COLUMN_CLASS.phase },
    { labelKey: "ServerMonitor_Column_Method", className: COLUMN_CLASS.method },
    { labelKey: "ServerMonitor_Column_Path", className: COLUMN_CLASS.path },
    { labelKey: "ServerMonitor_Column_Status", className: COLUMN_CLASS.status },
    { labelKey: "ServerMonitor_Column_Duration", className: COLUMN_CLASS.duration },
    { labelKey: "ServerMonitor_Column_Message", className: COLUMN_CLASS.message },
  ];

  // The header sits outside the scroll area, so it stays put (sticky) while the rows scroll under it.
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-8 shrink-0 items-center gap-3 border-b border-border bg-muted/50 px-4 text-xs font-semibold text-muted-foreground">
        {columns.map((column) => (
          <span key={column.labelKey} className={cn(column.className, "truncate whitespace-nowrap")}>
            {t(column.labelKey)}
          </span>
        ))}
      </div>

      {items.length === 0 ? (
        <div
          className="min-h-0 flex-1 overflow-auto px-4 py-3"
          role="log"
          aria-label={t("ServerMonitor_Traffic_Title")}
        >
          <ListEmpty label={t("ServerMonitor_Empty")} />
        </div>
      ) : (
        <div
          ref={scrollRef}
          className="min-h-0 flex-1 overflow-auto"
          role="log"
          aria-label={t("ServerMonitor_Traffic_Title")}
        >
          <div className="relative" style={{ height: virtualizer.getTotalSize() }}>
            {virtualizer.getVirtualItems().map((row) => (
              <div
                key={row.key}
                className={cn("absolute left-0 top-0 w-full", row.index % 2 === 1 && ZEBRA)}
                style={{ transform: `translateY(${row.start}px)` }}
              >
                <TrafficRow
                  entry={items[row.index]}
                  selected={selected.has(row.index)}
                  onToggle={() => onToggle(row.index)}
                />
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
