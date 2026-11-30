import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { TroubleshootLink } from "@/components/TroubleshootLink";
import { intToPaddedId } from "@/lib/format";
import { SCAN_LINKS } from "@/manual/troubleshootingLinks";
import type { RetryState } from "@/lib/missingDevicesRetry";
import type { MergeSummary } from "@/lib/deviceMerge";

/** The banner's second line — the retry controller's state, or `null` while idle. */
function retryLineKey(retry: RetryState): string | null {
  switch (retry.phase) {
    case "waiting":
      return "MissingDevices_RetryWaiting";
    case "pinging":
      return "MissingDevices_RetryPinging";
    case "done":
      switch (retry.outcome) {
        case "exhausted":
          return "MissingDevices_RetryExhausted";
        case "cancelled":
          return "MissingDevices_RetryCancelled";
        case "all-found":
          return "MissingDevices_RetryAllFound";
        default:
          return null;
      }
    default:
      return null;
  }
}

/**
 * Dashboard notice for saved devices the last scan did not find
 * (`docs/scan-saved-devices-plan.md` §4.4). Rendered by `DashboardPage` whenever
 * `summary.missingIds.length > 0`.
 */
export function MissingDevicesBanner({
  summary,
  retry,
}: {
  summary: MergeSummary;
  /** `retryNow` is set once `useMissingDevicesRetry` wires the running controller into the store. */
  retry: RetryState & { retryNow?: () => void };
}) {
  const { t } = useTranslation();
  const lineKey = retryLineKey(retry);
  // §10 F1 — visible for the two states a "지금 재검색" click can affect; hidden once idle/done.
  const showRetryNow = retry.phase === "waiting" || retry.phase === "pinging";

  return (
    <div
      role="status"
      className="space-y-1 rounded-lg border border-[var(--conn-caution-fg)] bg-card px-3 py-2 text-sm text-[var(--conn-caution-fg)]"
    >
      <div className="flex items-center justify-between gap-2">
        <p>
          {t("MissingDevices_Banner", {
            count: summary.missingIds.length,
            ids: summary.missingIds.map(intToPaddedId).join(", "),
          })}{" "}
          <TroubleshootLink link={SCAN_LINKS.missingSaved} />
        </p>
        {showRetryNow && (
          <Button
            variant="ghost"
            size="sm"
            disabled={retry.phase === "pinging"}
            onClick={() => retry.retryNow?.()}
          >
            {t("MissingDevices_RetryNow")}
          </Button>
        )}
      </div>
      {lineKey && (
        <p className="text-xs">
          {t(lineKey, {
            attempt: retry.attempt,
            max: retry.maxAttempts,
            seconds: retry.nextAttemptAt
              ? Math.max(0, Math.ceil((retry.nextAttemptAt - Date.now()) / 1000))
              : 0,
            count: retry.missingIds.length,
          })}
        </p>
      )}
      {summary.outOfRangeIds.length > 0 && (
        <p className="text-xs">
          {t("MissingDevices_OutOfRange", {
            ids: summary.outOfRangeIds.map(intToPaddedId).join(", "),
          })}
        </p>
      )}
    </div>
  );
}
