import { RotateCcw } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { deviceResetPingStats } from "@/ipc/device";
import type { DeviceDto } from "@/ipc/DeviceDto";
import { pingSuccessRate } from "@/lib/pingStats";
import { useDeviceDetailStore } from "@/stores/deviceDetailStore";
import { useDeviceStore } from "@/stores/deviceStore";

/**
 * 점검 tab's status-poll PING figures with 집계 초기화. Reads the dashboard's live entry (status
 * events keep it current, also for a silent device), else the detail page's own snapshot.
 */
export function PingStatsCard({ deviceId, device }: { deviceId: number; device: DeviceDto | null }) {
  const { t } = useTranslation();
  const live = useDeviceStore((state) => state.devices[deviceId]);
  const source = live ?? device;
  if (!source) return null;
  const rate = pingSuccessRate(source.pingOk, source.pingTotal);

  const reset = async () => {
    try {
      await deviceResetPingStats(deviceId);
    } catch {
      return; // `ipc/invoke.ts` already toasted this.
    }
    // A device off the dashboard gets no status event, so clear the snapshot here.
    useDeviceDetailStore.setState((state) =>
      state.device?.id === deviceId ? { device: { ...state.device, pingTotal: 0, pingOk: 0 } } : {},
    );
  };

  return (
    <div
      data-testid="ping-stats"
      className="flex flex-wrap items-center gap-6 rounded-lg border border-border bg-card p-4 text-xs text-muted-foreground"
    >
      <h2 className="font-medium">{t("DeviceDetail_Ping_Title")}</h2>
      <div className="flex items-center gap-2">
        <span>{t("DeviceDetail_Ping_Rate")}</span>
        <span className="font-semibold tabular-nums text-foreground">{rate === null ? "—" : `${rate}%`}</span>
      </div>
      <div className="flex items-center gap-2">
        <span>{t("DeviceDetail_Ping_Count")}</span>
        <span className="font-semibold tabular-nums text-foreground">
          {source.pingOk.toLocaleString()} / {source.pingTotal.toLocaleString()}
        </span>
      </div>
      {source.consecutivePingMisses > 0 && (
        <span className="text-[var(--conn-caution-fg)]">
          {t("DeviceDetail_Ping_Misses", { count: source.consecutivePingMisses })}
        </span>
      )}
      <Button
        variant="outline"
        size="sm"
        className="ml-auto"
        icon={<RotateCcw size={12} aria-hidden="true" />}
        disabled={source.pingTotal === 0}
        onClick={() => void reset()}
      >
        {t("DeviceDetail_Ping_Reset")}
      </Button>
    </div>
  );
}
