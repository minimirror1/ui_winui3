import { useTranslation } from "react-i18next";
import type { MergeSummary } from "@/lib/deviceMerge";

/**
 * One muted plain-language line above the grid, only when the scan and the saved list disagree
 * (a saved device did not answer, or the scan found a device that is not saved). The full
 * reconciliation counts stay in the hover title for technicians.
 */
export function DeviceSourceSummary({ summary }: { summary: MergeSummary }) {
  const { t } = useTranslation();
  const missing = summary.missingIds.length;
  const extra = summary.extraIds.length;
  if (missing === 0 && extra === 0) {
    return null;
  }

  const parts: string[] = [];
  if (missing > 0) {
    parts.push(t("Dashboard_SourceSummary_Partial", { saved: summary.savedCount, both: summary.bothCount }));
  } else if (summary.savedCount > 0) {
    parts.push(t("Dashboard_SourceSummary_AllMatched", { saved: summary.savedCount }));
  }
  if (extra > 0) {
    parts.push(t("Dashboard_SourceSummary_Extra", { count: extra }));
  }

  return (
    <p
      className="text-sm text-muted-foreground"
      title={t("Dashboard_SourceSummary", {
        saved: summary.savedCount,
        scanned: summary.scannedCount,
        both: summary.bothCount,
        missing,
        extra,
      })}
    >
      {parts.join(" · ")}
    </p>
  );
}
