import { ArrowDown, ArrowUp, Ban, Check, TriangleAlert } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Progress } from "@/components/ui/progress";
import { cn } from "@/lib/cn";
import { formatByteSize } from "@/lib/format";
import { useDeviceDisplayName } from "@/lib/useDeviceDisplayName";
import { useMotionTransferStore } from "@/stores/motionTransferStore";
import {
  DONE_SHOWN_MS,
  FAILED_SHOWN_MS,
  progressPercent,
  useSerialProgressStore,
  type SerialTransfer,
} from "@/stores/serialProgressStore";

/** The fade at the end of a finished row; `serial-progress-leave` in `app.css` runs this long. */
const LEAVE_MS = 300;

const LABEL_KEYS = {
  running: "SerialProgress_Running",
  ok: "SerialProgress_Done",
  failed: "SerialProgress_Failed",
  cancelled: "SerialProgress_Cancelled",
} as const;

const OUTCOME_ICONS = { ok: Check, failed: TriangleAlert, cancelled: Ban } as const;

function TransferRow({ transfer, onNavigate }: { transfer: SerialTransfer; onNavigate: (to: string) => void }) {
  const { t } = useTranslation();
  const device = useDeviceDisplayName(transfer.deviceId);
  const { operation, direction, deviceId, fileName, unit, done, total, outcome } = transfer;
  const label = t(LABEL_KEYS[outcome ?? "running"], { operation: t(`SerialProgress_Op_${operation}`) });
  const percent = progressPercent(transfer);
  const amount =
    unit === "packets"
      ? t("SerialProgress_Packets", { done, total })
      : [done, total].filter((bytes) => bytes !== null).map(formatByteSize).join(" / ");
  const Icon = outcome ? OUTCOME_ICONS[outcome] : direction === "tx" ? ArrowUp : ArrowDown;
  const shownMs = outcome === "failed" ? FAILED_SHOWN_MS : DONE_SHOWN_MS;

  // The button covers the whole row (`after:`) but does not contain the bar: a button's children have
  // no roles of their own, so a progressbar inside it would be lost to screen readers.
  return (
    <div
      data-testid="serial-progress-row"
      className={cn(
        "relative space-y-1 rounded-md px-3 py-1.5 transition-colors hover:bg-muted",
        outcome && "serial-progress-leave",
      )}
      style={outcome ? { animationDelay: `${shownMs - LEAVE_MS}ms` } : undefined}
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
        <Icon
          aria-hidden="true"
          className={cn("h-3 w-3 shrink-0", outcome === "failed" ? "text-[var(--tone-fault)]" : "text-primary")}
        />
        <span className="min-w-0 flex-1">{label}</span>{" "}
        {outcome === null && percent !== null && <span className="shrink-0 tabular-nums">{percent}%</span>}
      </button>
      <Progress
        size="xs"
        onCanvas
        value={percent ?? 0}
        indeterminate={percent === null}
        ariaLabel={`${label} · ${device}`}
        color={outcome === "failed" ? "var(--tone-fault)" : undefined}
      />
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
