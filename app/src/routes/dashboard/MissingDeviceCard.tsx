import type { MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router";
import { WifiOff } from "lucide-react";
import { useDeviceDisplayName } from "@/lib/useDeviceDisplayName";
import { intToPaddedId } from "@/lib/format";
import type { RetryState } from "@/lib/missingDevicesRetry";
import type { SavedDeviceDto } from "@/ipc/SavedDeviceDto";

/** The retry line this card shows while its id is still being retried — a subset of `RetryPhase`. */
function retryLineKey(retry: RetryState): string | null {
  if (retry.phase === "waiting") {
    return "MissingDevices_RetryWaiting";
  }
  if (retry.phase === "pinging") {
    return "MissingDevices_RetryPinging";
  }
  if (retry.phase === "done" && retry.outcome === "exhausted") {
    return "MissingDevices_RetryExhausted";
  }
  return null;
}

/**
 * Dashboard placeholder for a saved device the last scan did not find
 * (`docs/scan-saved-devices-plan.md` §4.4). Deliberately has **no** `data-device-card` — this is
 * what keeps `shell/useSpacePlayPause.ts`'s `closest("[data-device-card]")` from ever targeting a
 * placeholder. The root delegates clicks to the device detail route the same way `DeviceCard`
 * does; the name/status `<Link>` is the keyboard entry.
 */
export function MissingDeviceCard({
  saved,
  retry,
}: {
  saved: SavedDeviceDto;
  retry: RetryState;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  // `saved` is the store entry itself; its name also backs tests that render the card without the store.
  const displayName = useDeviceDisplayName(saved.id, saved.name);
  const isRetrying = retry.missingIds.includes(saved.id);
  const lineKey = isRetrying ? retryLineKey(retry) : null;
  const seconds = retry.nextAttemptAt
    ? Math.max(0, Math.ceil((retry.nextAttemptAt - Date.now()) / 1000))
    : 0;

  const handleCardClick = (event: MouseEvent<HTMLElement>) => {
    if ((event.target as Element).closest("a, button, input, select, textarea, [role='button']")) {
      return;
    }
    if (window.getSelection()?.toString()) {
      return;
    }
    navigate(`/devices/${saved.id}`);
  };

  return (
    <article
      data-testid="missing-device-card"
      onClick={handleCardClick}
      // No resting shadow: the dashed, flat card is the "not here" look. Hover still answers the click target.
      className="group relative flex cursor-pointer flex-col gap-3 overflow-hidden rounded-lg border border-dashed border-border bg-card py-3 pl-4 pr-3 transition-colors hover:border-border-strong"
    >
      <div className="flex items-start justify-between gap-2">
        <Link to={`/devices/${saved.id}`} className="min-w-0" title={t("DeviceCard_OpenDetail")}>
          <p className="truncate text-xs text-muted-foreground group-hover:underline">
            {displayName}
          </p>
          <p className="flex items-center gap-1.5 text-lg font-semibold leading-tight text-muted-foreground">
            <WifiOff size={16} aria-hidden="true" className="shrink-0" />
            {t("DeviceCard_Status_NoResponse")}
          </p>
        </Link>
        <span className="flex shrink-0 items-center gap-1.5 text-sm font-light text-muted-foreground">
          {intToPaddedId(saved.id)}
        </span>
      </div>

      {saved.note && <p className="text-xs text-muted-foreground">{saved.note}</p>}

      {lineKey && (
        <p className="text-xs text-[var(--conn-caution-fg)]">
          {t(lineKey, {
            attempt: retry.attempt,
            max: retry.maxAttempts,
            seconds,
            count: retry.missingIds.length,
          })}
        </p>
      )}

      <span
        aria-hidden="true"
        className="ml-auto text-2xs text-muted-foreground group-hover:text-foreground"
      >
        {t("DeviceCard_DetailHint")}
      </span>
    </article>
  );
}
