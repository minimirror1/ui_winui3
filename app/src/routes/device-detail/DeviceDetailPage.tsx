import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useDeviceDetailStore } from "@/stores/deviceDetailStore";
import { cn } from "@/lib/cn";
import { DeviceHeader } from "./DeviceHeader";
import { MotionControlCard } from "./MotionControlCard";
import { FileInfoCard } from "./FileInfoCard";
import { MotorGrid } from "./MotorGrid";
import { FilesTab } from "./FilesTab";
import { PowerTab } from "./PowerTab";
import { MotionTab } from "./MotionTab";
import { useMotorPolling } from "./useMotorPolling";
import { useDeviceVersion } from "./useDeviceVersion";

const TABS = ["overview", "power", "motion", "files", "inspect"] as const;
type DetailTab = (typeof TABS)[number];

const TAB_LABEL_KEY: Record<DetailTab, string> = {
  overview: "DeviceDetail_Tab_Overview",
  power: "DeviceDetail_Tab_Power",
  motion: "DeviceDetail_Tab_Motion",
  files: "DeviceDetail_Tab_Files",
  inspect: "DeviceDetail_Tab_Inspect",
};

/**
 * Port of `DeviceDetailPage.xaml` + `DeviceDetailViewModel`: header, tab scaffold, the Overview
 * (재생) tab (motion control + file info), the Power tab (relay safety lock), the Motion/Files
 * transfer tabs, and the Inspect (점검) tab (motor grid — moved here from Overview so Overview is
 * playback-only).
 */
export function DeviceDetailPage({ deviceId }: { deviceId: number }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [tab, setTab] = useState<DetailTab>("overview");

  const device = useDeviceDetailStore((state) => state.device);
  const loadError = useDeviceDetailStore((state) => state.loadError);

  // `LoadDeviceSnapshotAsync` — status, then the file listing. The listing is not the Files
  // tab's own business: the Overview tab's Data Points field is `ApplyMotionFileSummary`'s only
  // real output, so it has to be loaded with the device rather than when the tab is opened.
  // Motors are the third step, loaded by `useMotorPolling`.
  useEffect(() => {
    void (async () => {
      const store = useDeviceDetailStore.getState();
      await store.loadDevice(deviceId);
      await store.fetchFiles(deviceId);
    })();
    return () => useDeviceDetailStore.getState().reset();
  }, [deviceId]);

  // `SetMotorsPollingAllowed` — only polls while this component has the Inspect tab mounted.
  useMotorPolling(tab === "inspect" ? deviceId : null);

  // Asked once per device id, whatever tab is open — the header is always on screen. Not polled;
  // see `useDeviceVersion`.
  const version = useDeviceVersion(deviceId);

  return (
    <div className="space-y-4">
      <DeviceHeader device={device} version={version} onBack={() => navigate("/dashboard")} />

      {loadError && (
        <p className="text-sm text-[var(--conn-critical)]" role="alert">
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
        <>
          <div className="max-w-md">
            <FileInfoCard device={device} />
          </div>
          <MotionControlCard deviceId={deviceId} device={device} />
        </>
      )}

      {/* Mounted only while the tab is open, so leaving it re-locks the relay (`LockRelay`). */}
      {tab === "power" && <PowerTab deviceId={deviceId} />}

      {tab === "motion" && <MotionTab deviceId={deviceId} />}

      {tab === "files" && <FilesTab deviceId={deviceId} />}

      {tab === "inspect" && <MotorGrid deviceId={deviceId} />}
    </div>
  );
}
