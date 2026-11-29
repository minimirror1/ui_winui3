import { useEffect } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useDeviceDetailStore, type DetailMessage } from "@/stores/deviceDetailStore";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/disclosure";
import { HelpButton } from "@/components/HelpButton";
import type { ScreenKey } from "@/manual";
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

const TAB_SCREEN_KEY: Record<DetailTab, ScreenKey> = {
  overview: "device/overview",
  power: "device/power",
  files: "device/files",
  inspect: "device/inspect",
};

function isDetailTab(value: string | null): value is DetailTab {
  return value !== null && (TABS as readonly string[]).includes(value);
}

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
  const [searchParams, setSearchParams] = useSearchParams();
  const tabParam = searchParams.get("tab");
  const tab: DetailTab = isDetailTab(tabParam) ? tabParam : "overview";
  const setTab = (next: DetailTab) => {
    setSearchParams(
      (params) => {
        const updated = new URLSearchParams(params);
        updated.set("tab", next);
        return updated;
      },
      { replace: true },
    );
  };

  const device = useDeviceDetailStore((state) => state.device);
  const deviceLoadError = useDeviceDetailStore((state) => state.deviceLoadError);
  const motorsLoadError = useDeviceDetailStore((state) => state.motorsLoadError);
  const filesLoadError = useDeviceDetailStore((state) => state.filesLoadError);

  // `LoadDeviceSnapshotAsync` — status, then the file listing. The listing is not the Files
  // tab's own business: the Overview tab's Data Points field is `ApplyMotionFileSummary`'s only
  // real output, so it has to be loaded with the device rather than when the tab is opened.
  // Motors are the third step, loaded by `useMotorPolling`.
  // `active` stops the chain between the two steps once this device is left: `reset()` already
  // drops answers to requests made before it, but `fetchFiles` would be a new request.
  useEffect(() => {
    let active = true;
    void (async () => {
      const store = useDeviceDetailStore.getState();
      await store.loadDevice(deviceId);
      if (!active) return;
      await store.fetchFiles(deviceId);
    })();
    return () => {
      active = false;
      useDeviceDetailStore.getState().reset();
    };
  }, [deviceId]);

  // `SetMotorsPollingAllowed` — only polls while this component has the Inspect tab mounted.
  useMotorPolling(tab === "inspect" ? deviceId : null);

  // Asked once per device id, whatever tab is open — the header is always on screen. Not polled;
  // see `useDeviceVersion`.
  const version = useDeviceVersion(deviceId);

  return (
    <div className="space-y-4">
      <DeviceHeader device={device} onBack={() => navigate("/dashboard")} tab={tab} />

      <LoadErrorAlert
        error={deviceLoadError}
        onRetry={() => void useDeviceDetailStore.getState().loadDevice(deviceId)}
      />
      <LoadErrorAlert
        error={motorsLoadError}
        onRetry={() => void useDeviceDetailStore.getState().fetchMotors(deviceId)}
      />
      <LoadErrorAlert
        error={filesLoadError}
        onRetry={() => void useDeviceDetailStore.getState().fetchFiles(deviceId, true)}
      />

      <div className="flex items-center justify-between gap-2 border-b border-[hsl(var(--border))]">
        <div role="tablist" className="flex gap-1">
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
        <HelpButton screenKey={TAB_SCREEN_KEY[tab]} />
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

/**
 * One section's load failure (`RegisterLoadError`): the translated sentence, a retry that runs
 * that section's loader again, and the raw backend text folded under "자세히".
 */
function LoadErrorAlert({ error, onRetry }: { error: DetailMessage | null; onRetry: () => void }) {
  const { t } = useTranslation();
  if (!error) return null;
  return (
    <div
      role="alert"
      className="space-y-2 rounded-md border border-[var(--conn-critical)] p-3 text-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[var(--conn-critical)]">{t(error.key, error.params)}</p>
        <Button type="button" variant="outline" onClick={onRetry}>
          {t("DeviceDetail_Retry")}
        </Button>
      </div>
      {error.detail && (
        <Disclosure summary={t("DeviceDetail_ErrorDetails")} className="text-xs">
          <p className="mt-1 break-all font-mono text-xs text-[hsl(var(--muted-foreground))]">
            {error.detail}
          </p>
        </Disclosure>
      )}
    </div>
  );
}
