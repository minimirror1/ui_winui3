import { useEffect, useMemo, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { HelpButton } from "@/components/HelpButton";
import { Menu } from "@/components/ui/menu";
import { Progress } from "@/components/ui/progress";
import { cn } from "@/lib/cn";
import { mergeDashboardDevices, summarizeMerge } from "@/lib/deviceMerge";
import { summarizeDevices } from "@/lib/deviceSummary";
import { DEVICE_SCAN_LOG_EVENT, DEVICE_SCAN_PROGRESS_EVENT } from "@/ipc/events";
import type { ScanLogPayload } from "@/ipc/ScanLogPayload";
import type { ScanProgressPayload } from "@/ipc/ScanProgressPayload";
import { useConnectionStore } from "@/stores/connectionStore";
import { useDeviceStore } from "@/stores/deviceStore";
import { useMissingDevicesStore } from "@/stores/missingDevicesStore";
import { useSavedDevicesStore } from "@/stores/savedDevicesStore";
import { DeviceCard } from "./DeviceCard";
import { DeviceSourceSummary } from "./DeviceSourceSummary";
import { MissingDeviceCard } from "./MissingDeviceCard";
import { MissingDevicesBanner } from "./MissingDevicesBanner";
import { SavedDevicesEditor } from "./SavedDevicesEditor";
import { ScanDialog } from "./ScanDialog";
import { SummaryStrip } from "./SummaryStrip";
import { useDeviceStatusEvents } from "./useDeviceStatusEvents";
import { useMissingDevicesRetry } from "./useMissingDevicesRetry";

/**
 * Port of `DashboardPage.xaml` / `DashboardViewModel`. The `CommandBar` becomes a plain header
 * row whose `장치 검색` button opens the modal `ScanDialog` (docs/scan-saved-devices-plan.md
 * §4.4) — the range inputs and the "검색 시작" action live there now; the `GridView` becomes a
 * responsive CSS grid. `DashboardViewModel.ScanAsync` opened the dialog and read `FoundDevices`
 * back out of it — here the header, the dialog and the grid all read and write the same
 * `deviceStore` directly, so there is nothing to hand back explicitly.
 */
export default function DashboardRoute() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const [scanDialogOpen, setScanDialogOpen] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const order = useDeviceStore((state) => state.order);
  const devices = useDeviceStore((state) => state.devices);
  const lastScan = useDeviceStore((state) => state.lastScan);
  const isScanning = useDeviceStore((state) => state.isScanning);
  const scanProgress = useDeviceStore((state) => state.scanProgress);
  const connected = useConnectionStore((state) => state.status.connected);
  const savedList = useSavedDevicesStore((state) => state.list);
  const savedDevicesLoaded = useSavedDevicesStore((state) => state.loaded);
  const loadError = useSavedDevicesStore((state) => state.loadError);
  const retryState = useMissingDevicesStore((state) => state);
  const hasSavedList = savedList !== null;

  const rows = useMemo(
    () => mergeDashboardDevices(savedList?.devices ?? null, devices, order),
    [savedList, devices, order],
  );
  const summary = useMemo(
    () =>
      summarizeMerge(
        rows,
        lastScan ? { startId: lastScan.startId, endId: lastScan.endId } : null,
      ),
    [rows, lastScan],
  );
  const deviceSummary = useMemo(() => summarizeDevices(rows), [rows]);

  useDeviceStatusEvents();
  useMissingDevicesRetry();

  useEffect(() => {
    if (!savedDevicesLoaded) {
      void useSavedDevicesStore.getState().load();
    }
  }, [savedDevicesLoaded]);

  // `{ openScan: true }` — e.g. the "장치 찾기" action on the connect-success toast. The state is
  // dropped right away so Back/refresh does not reopen the dialog.
  const openScanRequested = (location.state as { openScan?: boolean } | null)?.openScan === true;
  useEffect(() => {
    if (openScanRequested) {
      setScanDialogOpen(true);
      navigate(location.pathname, { replace: true, state: null });
    }
  }, [openScanRequested, location.pathname, navigate]);

  useEffect(() => {
    const unlisten = listen<ScanProgressPayload>(DEVICE_SCAN_PROGRESS_EVENT, (event) => {
      useDeviceStore.getState().applyScanProgress(event.payload);
    }).catch(() => undefined);

    return () => {
      void unlisten.then((fn) => fn?.());
    };
  }, []);

  useEffect(() => {
    const unlisten = listen<ScanLogPayload>(DEVICE_SCAN_LOG_EVENT, (event) => {
      useDeviceStore.getState().appendScanLog({
        id: event.payload.id,
        phase: event.payload.phase,
        message: event.payload.message,
        elapsedMs: event.payload.elapsedMs,
      });
    }).catch(() => undefined);

    return () => {
      void unlisten.then((fn) => fn?.());
    };
  }, []);

  const skeletonCount = scanProgress?.total ?? 0;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <h1 className="text-lg font-semibold">{t("Dashboard_Devices.Text")}</h1>
        <HelpButton screenKey="dashboard" />
        <Button disabled={isScanning} onClick={() => setScanDialogOpen(true)}>
          {t("Dashboard_Scan.Label")}
        </Button>
        <Menu
          label={t("Dashboard_MoreActions")}
          items={[
            {
              label: t("SavedDevices_SaveFromScan"),
              disabled: order.length === 0 || isScanning,
              onSelect: () =>
                void useSavedDevicesStore.getState().saveFromScan(order.map((id) => devices[id])),
            },
            {
              label: t("SavedDevices_Edit"),
              onSelect: () => setEditorOpen(true),
            },
          ]}
        />
      </div>

      <ScanDialog open={scanDialogOpen} onOpenChange={setScanDialogOpen} />
      <SavedDevicesEditor open={editorOpen} onOpenChange={setEditorOpen} />

      {loadError && (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-[var(--conn-caution-fg)] px-3 py-2 text-sm text-[var(--conn-caution-fg)]">
          <span>{t("SavedDevices_LoadError", { message: loadError })}</span>
          <Button variant="outline" size="sm" onClick={() => setEditorOpen(true)}>
            {t("SavedDevices_Edit")}
          </Button>
        </div>
      )}

      {rows.length > 0 && <SummaryStrip summary={deviceSummary} />}

      {hasSavedList && summary.missingIds.length > 0 && <DeviceSourceSummary summary={summary} />}
      {summary.missingIds.length > 0 && (
        <MissingDevicesBanner summary={summary} retry={retryState} />
      )}

      {isScanning && <Progress value={scanProgress?.progress ?? 0} />}

      {!connected && !isScanning && rows.length === 0 && (
        <div className="space-y-3 rounded-lg border border-[hsl(var(--border))] p-6 text-center">
          <p className="text-sm text-[hsl(var(--muted-foreground))]">
            {t("Dashboard_Empty_NotConnected")}
          </p>
          <Button onClick={() => navigate("/setup/connection")}>{t("Dashboard_Empty_Connect")}</Button>
        </div>
      )}

      {connected && rows.length === 0 && !isScanning && (
        <div className="space-y-3 rounded-lg border border-[hsl(var(--border))] p-6 text-center">
          <p className="text-sm text-[hsl(var(--muted-foreground))]">{t("Dashboard_Empty_Scan")}</p>
        </div>
      )}

      <div
        className={cn(
          "grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-4",
          isScanning && "opacity-60",
        )}
      >
        {rows.map((row) =>
          row.device ? (
            <DeviceCard key={row.id} device={row.device} />
          ) : (
            <MissingDeviceCard key={row.id} saved={row.saved!} retry={retryState} />
          ),
        )}
        {isScanning &&
          Array.from({ length: skeletonCount }, (_, index) => (
            <div
              key={`scan-skeleton-${index}`}
              data-testid="device-card-skeleton"
              className="h-[160px] animate-pulse rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--muted))]"
            />
          ))}
      </div>
    </div>
  );
}
