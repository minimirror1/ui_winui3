import { useTranslation } from "react-i18next";
import type { MergeSummary } from "@/lib/deviceMerge";

/** One muted summary line above the grid, shown whenever a saved list is loaded. */
export function DeviceSourceSummary({ summary }: { summary: MergeSummary }) {
  const { t } = useTranslation();

  return (
    <p className="text-sm text-[hsl(var(--muted-foreground))]">
      {t("Dashboard_SourceSummary", {
        saved: summary.savedCount,
        scanned: summary.scannedCount,
        both: summary.bothCount,
        missing: summary.missingIds.length,
        extra: summary.extraIds.length,
      })}
    </p>
  );
}
