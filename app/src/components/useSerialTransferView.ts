import type { CSSProperties } from "react";
import { ArrowDown, ArrowUp, Ban, Check, TriangleAlert, type LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { ProgressProps } from "@/components/ui/progress";
import { formatByteSize } from "@/lib/format";
import { useDeviceDisplayName } from "@/lib/useDeviceDisplayName";
import { DONE_SHOWN_MS, FAILED_SHOWN_MS, progressPercent, type SerialTransfer } from "@/stores/serialProgressStore";

/** The fade at the end of a finished row; `serial-progress-leave` in `app.css` runs this long. */
const LEAVE_MS = 300;

const LABEL_KEYS = {
  running: "SerialProgress_Running",
  ok: "SerialProgress_Done",
  failed: "SerialProgress_Failed",
  cancelled: "SerialProgress_Cancelled",
} as const;

const OUTCOME_ICONS = { ok: Check, failed: TriangleAlert, cancelled: Ban } as const;

export interface SerialTransferView {
  /** 「파일 저장 중」, 「파일 저장 실패」… */
  label: string;
  device: string;
  /** Packets or bytes moved, of how many. */
  amount: string;
  /** `null`: running, no idea how far. */
  percent: number | null;
  Icon: LucideIcon;
  iconClass: string;
  bar: Pick<ProgressProps, "value" | "indeterminate" | "ariaLabel" | "color" | "onCanvas">;
  /** On the element that holds it all: fades an ended transfer out just before the store drops it. */
  leaveClass: string | undefined;
  leaveStyle: CSSProperties | undefined;
}

/**
 * The words, icon and bar of one serial transfer, the same wherever it is drawn: the sidebar's row
 * (`shell/SerialProgressIndicator`) and the file compare dialog's footer, which covers that row.
 */
export function useSerialTransferView(transfer: SerialTransfer): SerialTransferView {
  const { t } = useTranslation();
  const device = useDeviceDisplayName(transfer.deviceId);
  const { operation, direction, unit, done, total, outcome } = transfer;
  const label = t(LABEL_KEYS[outcome ?? "running"], { operation: t(`SerialProgress_Op_${operation}`) });
  const percent = progressPercent(transfer);
  const shownMs = outcome === "failed" ? FAILED_SHOWN_MS : DONE_SHOWN_MS;

  return {
    label,
    device,
    amount:
      unit === "packets"
        ? t("SerialProgress_Packets", { done, total })
        : [done, total].filter((bytes) => bytes !== null).map(formatByteSize).join(" / "),
    percent,
    Icon: outcome ? OUTCOME_ICONS[outcome] : direction === "tx" ? ArrowUp : ArrowDown,
    iconClass: outcome === "failed" ? "text-[var(--tone-fault)]" : "text-primary",
    bar: {
      value: percent ?? 0,
      indeterminate: percent === null,
      ariaLabel: `${label} · ${device}`,
      color: outcome === "failed" ? "var(--tone-fault)" : undefined,
      onCanvas: true,
    },
    leaveClass: outcome ? "serial-progress-leave" : undefined,
    leaveStyle: outcome ? { animationDelay: `${shownMs - LEAVE_MS}ms` } : undefined,
  };
}
