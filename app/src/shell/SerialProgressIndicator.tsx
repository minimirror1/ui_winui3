import { useTranslation } from "react-i18next";
import { Progress } from "@/components/ui/progress";
import { useSerialTransferView } from "@/components/useSerialTransferView";
import { cn } from "@/lib/cn";
import { useMotionTransferStore } from "@/stores/motionTransferStore";
import { useSerialProgressStore, type SerialTransfer } from "@/stores/serialProgressStore";

function TransferRow({ transfer, onNavigate }: { transfer: SerialTransfer; onNavigate: (to: string) => void }) {
  const { t } = useTranslation();
  const { direction, deviceId, fileName, outcome } = transfer;
  const { label, device, amount, percent, Icon, iconClass, bar, leaveClass, leaveStyle } = useSerialTransferView(transfer);

  // The button covers the whole row (`after:`) but does not contain the bar: a button's children have
  // no roles of their own, so a progressbar inside it would be lost to screen readers.
  return (
    <div
      data-testid="serial-progress-row"
      className={cn(
        "relative space-y-1 rounded-md px-3 py-1.5 transition-colors hover:bg-muted",
        leaveClass,
      )}
      style={leaveStyle}
    >
      <button
        type="button"
        title={
          fileName === null
            ? t("SerialProgress_Tooltip", { device, amount })
            : t("MotionIndicator_Tooltip", { name: fileName })
        }
        onClick={() => onNavigate(fileName === null ? "/diagnostics/serial" : `/devices/${deviceId}?tab=motion-files`)}
        // The same words as are drawn, in the one string the manual quotes.
        aria-label={
          fileName !== null && outcome === null && percent !== null
            ? t(direction === "tx" ? "MotionIndicator_Sending" : "MotionIndicator_Receiving", { percent })
            : undefined
        }
        className="flex w-full items-center gap-1.5 text-left text-xs after:absolute after:inset-0"
      >
        <Icon aria-hidden="true" className={cn("h-3 w-3 shrink-0", iconClass)} />
        <span className="min-w-0 flex-1">{label}</span>{" "}
        {outcome === null && percent !== null && <span className="shrink-0 tabular-nums">{percent}%</span>}
      </button>
      <Progress size="xs" {...bar} />
      <div className="flex justify-between gap-2 text-2xs text-muted-foreground">
        <span className="min-w-0 truncate">{device}</span>
        <span className="shrink-0 tabular-nums">{amount}</span>
      </div>
    </div>
  );
}

/**
 * The top of the sidebar's bottom block: a row with a bar for each serial transfer of several packets
 * — a motion file in either direction, and any long command or answer — and a row while a motion push
 * waits for the user's answer. Nothing while the link is idle or only short commands run.
 *
 * No live region here: what matters of a motion transfer is read out by the shell's `StatusAnnouncer`
 * (`useStatusAnnouncements`), and the page that started any other command reports its result.
 */
export function SerialProgressIndicator({ onNavigate }: { onNavigate: (to: string) => void }) {
  const { t } = useTranslation();
  const motion = useSerialProgressStore((state) => state.motion);
  const exchange = useSerialProgressStore((state) => state.exchange);
  const pushPrompt = useMotionTransferStore((state) => state.pushPrompt);

  return (
    <>
      {motion?.visible && <TransferRow transfer={motion} onNavigate={onNavigate} />}
      {pushPrompt && (
        <button
          type="button"
          title={t("MotionIndicator_Tooltip", { name: pushPrompt.name })}
          onClick={() => onNavigate(`/devices/${pushPrompt.deviceId}?tab=motion-files`)}
          className="flex w-full items-center gap-2 rounded-md px-3 py-1.5 text-xs transition-colors hover:bg-muted"
        >
          <span aria-hidden="true" className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-primary" />
          <span>{t("MotionIndicator_Waiting")}</span>
        </button>
      )}
      {exchange?.visible && <TransferRow transfer={exchange} onNavigate={onNavigate} />}
    </>
  );
}
