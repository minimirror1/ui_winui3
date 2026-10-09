import { useTranslation } from "react-i18next";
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
 * placeholder.
 */
export function MissingDeviceCard({
  saved,
  retry,
}: {
  saved: SavedDeviceDto;
  retry: RetryState;
}) {
  const { t } = useTranslation();
  const isRetrying = retry.missingIds.includes(saved.id);
  const lineKey = isRetrying ? retryLineKey(retry) : null;
  const seconds = retry.nextAttemptAt
    ? Math.max(0, Math.ceil((retry.nextAttemptAt - Date.now()) / 1000))
    : 0;

  return (
    <article
      data-testid="missing-device-card"
      className="relative flex flex-col gap-3 overflow-hidden rounded-lg border border-dashed border-[hsl(var(--border))] bg-[hsl(var(--card))] py-3 pl-4 pr-3 opacity-80"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-xs text-[hsl(var(--muted-foreground))]">{saved.name}</p>
          <p className="text-lg font-semibold leading-tight">
            {t("DeviceCard_Status_NoResponse")}
          </p>
        </div>
        <span className="flex shrink-0 items-center gap-1.5 text-sm font-light text-[hsl(var(--muted-foreground))]">
          <span
            data-testid="device-source-badge"
            className="rounded-full border border-[hsl(var(--border))] px-1.5 py-0.5 text-[10px] font-normal"
          >
            {t("DeviceCard_Source_Saved")}
          </span>
          {intToPaddedId(saved.id)}
        </span>
      </div>

      {saved.note && <p className="text-xs text-[hsl(var(--muted-foreground))]">{saved.note}</p>}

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
    </article>
  );
}
