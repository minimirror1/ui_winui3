import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useDeviceDetailStore } from "@/stores/deviceDetailStore";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import { DeviceHeader } from "./DeviceHeader";
import { MotionControlCard } from "./MotionControlCard";
import { FileInfoCard } from "./FileInfoCard";
import { DeviceInfoCard } from "./DeviceInfoCard";
import { MotorGrid } from "./MotorGrid";
import { FileManagementTab } from "./FileManagementTab";
import { PowerTab } from "./PowerTab";
import { useMotorPolling } from "./useMotorPolling";
import { useDeviceVersion } from "./useDeviceVersion";

const TABS = ["overview", "power", "files", "inspect"] as const;
type DetailTab = (typeof TABS)[number];

const TAB_LABEL_KEY: Record<DetailTab, string> = {
  overview: "DeviceDetail_Tab_Overview",
  power: "DeviceDetail_Tab_Power",
  files: "DeviceDetail_Tab_FileManagement",
  inspect: "DeviceDetail_Tab_Inspect",
};

/**
 * Port of `DeviceDetailPage.xaml` + `DeviceDetailViewModel`: header, tab scaffold, the Overview
 * (재생) tab (motion control + file info + a shortcut into 파일 관리), the Power tab (relay
 * safety lock), the 파일 관리 tab (motion transfer, with the 장치 파일 (고급) editor folded
 * underneath), and the Inspect (점검) tab (motor grid + device identity — moved here from the
 * header so Overview is playback-only and the header stays a one-line summary).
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
      <DeviceHeader device={device} onBack={() => navigate("/dashboard")} />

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
          <div className="max-w-md space-y-3">
            <FileInfoCard device={device} />
            <Button variant="outline" onClick={() => setTab("files")}>
              {t("DeviceDetail_ChangeFile")}
            </Button>
          </div>
          <MotionControlCard deviceId={deviceId} device={device} />
        </>
      )}

      {/* Mounted only while the tab is open, so leaving it re-locks the relay (`LockRelay`). */}
      {tab === "power" && <PowerTab deviceId={deviceId} />}

      {tab === "files" && <FileManagementTab deviceId={deviceId} />}

      {tab === "inspect" && (
        <>
          <MotorGrid deviceId={deviceId} />
          <DeviceInfoCard device={device} version={version} />
          <Link to="/diagnostics/serial" className="text-xs underline">
            {t("DeviceDetail_OpenSerialMonitor")}
          </Link>
        </>
      )}
    </div>
  );
}
