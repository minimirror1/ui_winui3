import { useTranslation } from "react-i18next";
import { useMotionTransferStore } from "@/stores/motionTransferStore";
import { transferPercent } from "@/routes/device-detail/MotionTab/transferProgress";

/**
 * Sidebar row shown while a motion file transfer runs anywhere in the app: direction + percent,
 * and a click back to that device's 모션 파일 tab. `onNavigate` is `AppShell`'s guarded navigation.
 *
 * No live region here: "started"/"finished" are read out by the shell's `StatusAnnouncer`
 * (`useStatusAnnouncements`), never the percent.
 */
export function MotionTransferIndicator({ onNavigate }: { onNavigate: (to: string) => void }) {
  const { t } = useTranslation();
  const active = useMotionTransferStore((state) => state.active);
  if (!active) {
    return null;
  }
  const percent = Math.round(transferPercent(active.latest.bytes, active.totalBytes));

  return (
    <div className="px-2 pt-2">
      <button
        type="button"
        title={t("MotionIndicator_Tooltip", { name: active.name })}
        onClick={() => onNavigate(`/devices/${active.deviceId}?tab=motion-files`)}
        className="flex w-full items-center gap-2 rounded-md px-3 py-1.5 text-xs transition-colors hover:bg-muted"
      >
        <span aria-hidden="true" className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-primary" />
        <span>
          {t(active.direction === "pull" ? "MotionIndicator_Receiving" : "MotionIndicator_Sending", { percent })}
        </span>
      </button>
    </div>
  );
}
