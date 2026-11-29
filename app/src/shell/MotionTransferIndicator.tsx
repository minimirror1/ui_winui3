import { useTranslation } from "react-i18next";
import { useMotionTransferStore } from "@/stores/motionTransferStore";
import { transferPercent } from "@/routes/device-detail/MotionTab/transferProgress";

/**
 * Sidebar row shown while a motion file transfer runs anywhere in the app: direction + percent,
 * and a click back to that device's 파일 관리 tab. `onNavigate` is `AppShell`'s guarded navigation.
 *
 * The live region carries only "started"/"finished" sentences — the percent sits outside it, so
 * a screen reader is not interrupted on every progress tick.
 */
export function MotionTransferIndicator({ onNavigate }: { onNavigate: (to: string) => void }) {
  const { t } = useTranslation();
  const active = useMotionTransferStore((state) => state.active);
  const lastFinished = useMotionTransferStore((state) => state.lastFinished);

  const announcement = active
    ? t(
        active.direction === "pull"
          ? "MotionIndicator_ReceiveStarted"
          : "MotionIndicator_SendStarted",
        { name: active.name },
      )
    : lastFinished
      ? t("MotionIndicator_Finished", { name: lastFinished.name })
      : "";

  const percent = active
    ? Math.round(transferPercent(active.latest.bytes, active.totalBytes))
    : 0;
  const tooltip = active ? t("MotionIndicator_Tooltip", { name: active.name }) : "";

  return (
    <>
      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>
      {active && (
        <div className="px-2 pt-2">
          <button
            type="button"
            title={tooltip}
            onClick={() => onNavigate(`/devices/${active.deviceId}?tab=files`)}
            className="flex w-full items-center gap-2 rounded-md px-3 py-1.5 text-xs transition-colors hover:bg-[hsl(var(--muted))] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--primary))]"
          >
            <span
              aria-hidden="true"
              className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-[hsl(var(--primary))]"
            />
            <span>
              {t(
                active.direction === "pull"
                  ? "MotionIndicator_Receiving"
                  : "MotionIndicator_Sending",
                { percent },
              )}
            </span>
          </button>
        </div>
      )}
    </>
  );
}
