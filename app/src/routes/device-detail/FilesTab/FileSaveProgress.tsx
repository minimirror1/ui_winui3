import { Progress } from "@/components/ui/progress";
import { useSerialTransferView } from "@/components/useSerialTransferView";
import { cn } from "@/lib/cn";
import { useSerialProgressStore, type SerialTransfer } from "@/stores/serialProgressStore";

/**
 * Which exchanges can be one send's. Ids only grow, so it is one after whatever ran when the send was
 * pressed and, once the send was answered, no later than the last one seen by then.
 */
export interface SaveExchangeIds {
  after: number;
  /** `Infinity` while the send runs. */
  upTo: number;
}

/**
 * How far the save sent from the compare dialog has got, next to its buttons: what the sidebar's row
 * says (`shell/SerialProgressIndicator`), from the same store and so under the same rules — nothing
 * for a short save, and a failure stays 4 s. Exchanges that are not that save show nothing.
 *
 * The event names no file. A save is one SAVE_FILE exchange with nothing after it, so the device, the
 * operation and the ids tell it apart.
 */
export function FileSaveProgress({ deviceId, ids }: { deviceId: number; ids: SaveExchangeIds }) {
  const exchange = useSerialProgressStore((state) => state.exchange);
  if (
    !exchange?.visible ||
    exchange.operation !== "FileSave" ||
    exchange.deviceId !== deviceId ||
    exchange.id <= ids.after ||
    exchange.id > ids.upTo ||
    // Answered, but the save still failed (the answer names another file): the alert has the result.
    (exchange.outcome === "ok" && ids.upTo !== Infinity)
  ) {
    return null;
  }
  return <SaveProgressRow transfer={exchange} />;
}

/** Shorter than the buttons beside it, so the footer keeps its height as this comes and goes. */
function SaveProgressRow({ transfer }: { transfer: SerialTransfer }) {
  const { label, amount, percent, Icon, iconClass, bar, leaveClass, leaveStyle } = useSerialTransferView(transfer);

  return (
    <div
      data-testid="file-save-progress"
      className={cn("mr-2 min-w-0 max-w-sm flex-1 space-y-1.5", leaveClass)}
      style={leaveStyle}
    >
      <div className="flex items-center gap-1.5 text-xs">
        <Icon aria-hidden="true" className={cn("h-3 w-3 shrink-0", iconClass)} />
        <span className="min-w-0 flex-1 truncate">{label}</span>
        <span className="shrink-0 tabular-nums text-muted-foreground">{amount}</span>
        {transfer.outcome === null && percent !== null && <span className="shrink-0 tabular-nums">{percent}%</span>}
      </div>
      <Progress size="xs" {...bar} />
    </div>
  );
}
