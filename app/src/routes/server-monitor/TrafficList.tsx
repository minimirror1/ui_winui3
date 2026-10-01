import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useVirtualizer } from "@tanstack/react-virtual";
import type { BackendTrafficEntryDto } from "@/ipc/BackendTrafficEntryDto";
import { TrafficRow, TRAFFIC_ROW_HEIGHT } from "./TrafficRow";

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
    { labelKey: "ServerMonitor_Column_Time", className: "w-[92px] shrink-0" },
    { labelKey: "ServerMonitor_Column_Phase", className: "w-[76px] shrink-0" },
    { labelKey: "ServerMonitor_Column_Method", className: "w-[64px] shrink-0" },
    { labelKey: "ServerMonitor_Column_Path", className: "min-w-0 flex-1" },
    { labelKey: "ServerMonitor_Column_Status", className: "w-[56px] shrink-0 text-right" },
    { labelKey: "ServerMonitor_Column_Duration", className: "w-[72px] shrink-0 text-right" },
    { labelKey: "ServerMonitor_Column_Message", className: "w-[200px] shrink-0" },
  ];

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-1">
      <div className="flex items-center gap-3 px-1 font-mono text-xs font-semibold text-[hsl(var(--muted-foreground))]">
        {columns.map((column) => (
          <span key={column.labelKey} className={column.className}>
            {t(column.labelKey)}
          </span>
        ))}
      </div>

      {items.length === 0 ? (
        <div
          className="h-full overflow-auto rounded-md border border-[hsl(var(--border))] p-2"
          role="log"
          aria-label={t("ServerMonitor_Traffic_Title")}
        >
          <p className="text-xs text-[hsl(var(--muted-foreground))]">{t("ServerMonitor_Empty")}</p>
        </div>
      ) : (
        <div
          ref={scrollRef}
          className="h-full overflow-auto rounded-md border border-[hsl(var(--border))]"
          role="log"
          aria-label={t("ServerMonitor_Traffic_Title")}
        >
          <div className="relative" style={{ height: virtualizer.getTotalSize() }}>
            {virtualizer.getVirtualItems().map((row) => (
              <div
                key={row.key}
                className="absolute left-0 top-0 w-full"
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
