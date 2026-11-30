import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { opsCompareStatusBrush } from "@/lib/color";
import { useOperatingHoursStore } from "@/stores/operatingHoursStore";
import { clockTimeText } from "../time";
import { COMPARE_STATUS_KEY, COMPARE_STATUS_MARK, useDevicePaneBusy } from "./model";
import { DeviceChip } from "./parts";

/** The last compare-all stays reachable after its dialog is closed: each device's verdict, and the dialog again. */
export function CompareResultsList() {
  const { t } = useTranslation();
  const compareResults = useOperatingHoursStore((state) => state.compareResults);
  const compareFinishedAt = useOperatingHoursStore((state) => state.compareFinishedAt);
  const reopenCompare = useOperatingHoursStore((state) => state.reopenCompare);
  const setCurrentDeviceId = useOperatingHoursStore((state) => state.setCurrentDeviceId);
  const busy = useDevicePaneBusy();

  if (compareFinishedAt === null) {
    return null;
  }
  return (
    <div className="space-y-1 rounded-md border border-border px-2 py-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          {t("OperatingHours_RangeStatus_Title", { time: clockTimeText(compareFinishedAt) })}
        </p>
        <Button variant="ghost" size="sm" onClick={reopenCompare}>
          {t("OperatingHours_RangeStatus_Reopen")}
        </Button>
      </div>
      <div className="flex max-h-20 flex-wrap gap-1 overflow-y-auto">
        {compareResults.map((result) => (
          <DeviceChip
            key={result.deviceId}
            deviceId={result.deviceId}
            mark={COMPARE_STATUS_MARK[result.status] ?? "✕"}
            color={opsCompareStatusBrush(result.status)}
            statusLabel={t(COMPARE_STATUS_KEY[result.status] ?? COMPARE_STATUS_KEY.error)}
            disabled={busy}
            onSelect={setCurrentDeviceId}
          />
        ))}
      </div>
    </div>
  );
}
