import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useDeviceDetailStore } from "@/stores/deviceDetailStore";
import { cn } from "@/lib/cn";
import { DeviceHeader } from "./DeviceHeader";
import { MotionControlCard } from "./MotionControlCard";
import { FileInfoCard } from "./FileInfoCard";
import { MotorGrid } from "./MotorGrid";
import { useMotorPolling } from "./useMotorPolling";

const TABS = ["overview", "power", "files"] as const;
type DetailTab = (typeof TABS)[number];

const TAB_LABEL_KEY: Record<DetailTab, string> = {
  overview: "DeviceDetail_Tab_Overview",
  power: "DeviceDetail_Tab_Power",
  files: "DeviceDetail_Tab_Files",
};

/**
 * Port of `DeviceDetailPage.xaml` + `DeviceDetailViewModel`: header, tab scaffold, and the
 * Overview tab (motion control, file info, motor grid). Files/Power are placeholders here —
 * Phase 9e/9f.
 */
export function DeviceDetailPage({ deviceId }: { deviceId: number }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [tab, setTab] = useState<DetailTab>("overview");

  const device = useDeviceDetailStore((state) => state.device);
  const loadError = useDeviceDetailStore((state) => state.loadError);

  useEffect(() => {
    void useDeviceDetailStore.getState().loadDevice(deviceId);
    return () => useDeviceDetailStore.getState().reset();
  }, [deviceId]);

  // `SetMotorsPollingAllowed` — only polls while this component has the Overview tab mounted.
  useMotorPolling(tab === "overview" ? deviceId : null);

  return (
    <div className="space-y-4">
      <DeviceHeader device={device} onBack={() => navigate("/dashboard")} />

      {loadError && (
        <p className="text-sm text-red-500" role="alert">
          {loadError}
        </p>
      )}

      <div role="tablist" className="flex gap-1 border-b border-[hsl(var(--border))]">
        {TABS.map((key) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={cn(
              "px-3 py-2 text-sm font-medium",
              tab === key
                ? "border-b-2 border-[hsl(var(--primary))] text-[hsl(var(--foreground))]"
                : "text-[hsl(var(--muted-foreground))]",
            )}
          >
            {t(TAB_LABEL_KEY[key])}
          </button>
        ))}
      </div>

      {tab === "overview" && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[380px_1fr]">
          <div className="space-y-4">
            <MotionControlCard deviceId={deviceId} device={device} />
            <FileInfoCard device={device} />
          </div>
          <MotorGrid deviceId={deviceId} />
        </div>
      )}

      {tab !== "overview" && (
        <p className="text-sm text-[hsl(var(--muted-foreground))]">{t(TAB_LABEL_KEY[tab])}</p>
      )}
    </div>
  );
}
