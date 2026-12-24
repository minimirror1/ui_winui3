import { useCallback, useEffect } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { useTranslation } from "react-i18next";
import { useDeviceDetailStore, type DetailMessage } from "@/stores/deviceDetailStore";
import { useComplianceStore } from "@/stores/complianceStore";
import { ComplianceSection } from "./compliance/ComplianceSection";
import { deviceErrorDetail } from "@/ipc/backendErrors";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/disclosure";
import { Tab, TabList, TabPanel, Tabs } from "@/components/ui/tabs";
import { HelpButton } from "@/components/HelpButton";
import { TroubleshootLink } from "@/components/TroubleshootLink";
import { troubleshootingForFileMessage, type TroubleshootingLink } from "@/manual/troubleshootingLinks";
import { DeviceHeader } from "./DeviceHeader";
import { MotionControlCard } from "./MotionControlCard";
import { FileInfoCard } from "./FileInfoCard";
import { DeviceInfoCard } from "./DeviceInfoCard";
import { MotorGrid } from "./MotorGrid";
import { PingStatsCard } from "./PingStatsCard";
import { FileManagementTab } from "./FileManagementTab";
import { MotionTab } from "./MotionTab";
import { DEVICE_TAB_HELP } from "./deviceTabHelp";
import { PowerTab } from "./PowerTab";
import { useMotorPolling } from "./useMotorPolling";
import { useDeviceVersion } from "./useDeviceVersion";
import { useDeviceDetailHotkeys } from "./useDeviceDetailHotkeys";

const TABS = ["overview", "power", "files", "motion-files", "inspect"] as const;
export type DetailTab = (typeof TABS)[number];

const TAB_LABEL_KEY: Record<DetailTab, string> = {
  overview: "DeviceDetail_Tab_Overview",
  power: "DeviceDetail_Tab_Power",
  files: "DeviceDetail_Tab_FileManagement",
  "motion-files": "DeviceDetail_Tab_Motion",
  inspect: "DeviceDetail_Tab_Inspect",
};

function isDetailTab(value: string | null): value is DetailTab {
  return value !== null && (TABS as readonly string[]).includes(value);
}

/**
 * Port of `DeviceDetailPage.xaml` + `DeviceDetailViewModel`: header, tab scaffold, the Overview
 * (재생) tab (motion control + file info + a shortcut into 모션 파일), the Power tab (relay
 * safety lock), the 파일 관리 tab (the device file browser/editor), the 모션 파일 tab (motion
 * transfer), and the Inspect (점검) tab (motor grid + device identity — moved here from the
 * header so Overview is playback-only and the header stays a one-line summary).
 */
export function DeviceDetailPage({ deviceId }: { deviceId: number }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const tabParam = searchParams.get("tab");
  const tab: DetailTab = isDetailTab(tabParam) ? tabParam : "overview";
  const setTab = useCallback((next: DetailTab) => {
    setSearchParams(
      (params) => {
        const updated = new URLSearchParams(params);
        updated.set("tab", next);
        return updated;
      },
      { replace: true },
    );
  }, [setSearchParams]);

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

  // `SetMotorsPollingAllowed` — only polls while this component has the Inspect tab mounted, and
  // not while the compliance test is using the port.
  const testing = useComplianceStore((state) => state.runningDeviceId !== null);
  useMotorPolling(tab === "inspect" && !testing ? deviceId : null);

  // Asked once per device id, whatever tab is open — the header is always on screen. Not polled;
  // see `useDeviceVersion`.
  const version = useDeviceVersion(deviceId);

  useDeviceDetailHotkeys({ deviceId: device?.id, tab, tabs: TABS, onTab: setTab });

  return (
    <div className="space-y-4">
      <Tabs value={tab} onValueChange={setTab} idBase="device-detail">
        {/* Header + tabs stay pinned while a long tab (파일 관리, 모션 파일) scrolls: `-top-4`/`pt-4` cancel the
            shell <main>'s p-4 so nothing shows through above it, and `data-sticky-header` keeps
            keyboard focus from scrolling a control under it (app.css). */}
        <div data-sticky-header className="sticky -top-4 z-20 -mt-4 bg-canvas pt-4">
          <DeviceHeader device={device} onBack={() => navigate("/dashboard")} tab={tab}>
            <div className="flex items-center gap-2">
              {/* `-mb-px` lays the strip's own border over the card edge, so the selected
                  underline sits on the card's bottom border. */}
              <TabList label={t("DeviceDetail_Tabs")} className="-mb-px flex-1">
                {TABS.map((key) => (
                  <Tab key={key} value={key}>
                    {t(TAB_LABEL_KEY[key])}
                  </Tab>
                ))}
              </TabList>
              <HelpButton {...DEVICE_TAB_HELP[tab]} />
            </div>
          </DeviceHeader>
        </div>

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
          link={troubleshootingForFileMessage(filesLoadError?.key)}
          onRetry={() => void useDeviceDetailStore.getState().fetchFiles(deviceId, true)}
        />

        <TabPanel value="overview" className="space-y-4">
          <MotionControlCard deviceId={deviceId} device={device} />
          <FileInfoCard
            device={device}
            action={
              <Button variant="outline" size="sm" onClick={() => setTab("motion-files")}>
                {t("DeviceDetail_ChangeFile")}
              </Button>
            }
          />
        </TabPanel>

        {/* Mounted only while the tab is open, so leaving it re-locks the relay (`LockRelay`). */}
        <TabPanel value="power">
          <PowerTab deviceId={deviceId} />
        </TabPanel>

        <TabPanel value="files">
          <FileManagementTab deviceId={deviceId} />
        </TabPanel>

        <TabPanel value="motion-files">
          <MotionTab deviceId={deviceId} />
        </TabPanel>

        <TabPanel value="inspect" className="space-y-4">
          <MotorGrid deviceId={deviceId} />
          <DeviceInfoCard device={device} version={version} />
          <PingStatsCard deviceId={deviceId} device={device} />
          <ComplianceSection deviceId={deviceId} />
          <Link to="/diagnostics/serial" className="text-xs underline">
            {t("DeviceDetail_OpenSerialMonitor")}
          </Link>
        </TabPanel>
      </Tabs>
    </div>
  );
}

/**
 * One section's load failure (`RegisterLoadError`): the translated sentence, a retry that runs
 * that section's loader again, and the raw backend text folded under "자세히".
 */
function LoadErrorAlert({
  error,
  link,
  onRetry,
}: {
  error: DetailMessage | null;
  link?: TroubleshootingLink | null;
  onRetry: () => void;
}) {
  const { t } = useTranslation();
  if (!error) return null;
  return (
    <div
      role="alert"
      className="space-y-2 rounded-md border border-[var(--conn-critical)] p-3 text-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[var(--conn-critical)]">
          {t(error.key, error.params)}
          {link && (
            <>
              {" "}
              <TroubleshootLink link={link} />
            </>
          )}
        </p>
        <Button type="button" variant="outline" onClick={onRetry}>
          {t("DeviceDetail_Retry")}
        </Button>
      </div>
      {error.detail && (
        <Disclosure summary={t("DeviceDetail_ErrorDetails")} className="text-xs">
          <p className="mt-1 break-all font-mono text-xs text-muted-foreground">
            {deviceErrorDetail(error.detail)}
          </p>
        </Disclosure>
      )}
    </div>
  );
}
