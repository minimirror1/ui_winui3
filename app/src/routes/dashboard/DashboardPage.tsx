import { useEffect, useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Search, TriangleAlert, Usb } from "lucide-react";
import { useLocation, useNavigate } from "react-router";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/disclosure";
import { EmptyState } from "@/components/EmptyState";
import { HelpButton } from "@/components/HelpButton";
import { Progress } from "@/components/ui/progress";
import { useTauriEvent } from "@/lib/useTauriEvent";
import { cn } from "@/lib/cn";
import { savedListAttention } from "@/lib/savedDeviceNameFormat";
import { mergeDashboardDevices, summarizeMerge } from "@/lib/deviceMerge";
import { summarizeDevices } from "@/lib/deviceSummary";
import { DEVICE_SCAN_LOG_EVENT, DEVICE_SCAN_PROGRESS_EVENT } from "@/ipc/events";
import { localizeRawErrorMessage } from "@/ipc/invoke";
import type { ScanLogPayload } from "@/ipc/ScanLogPayload";
import type { ScanProgressPayload } from "@/ipc/ScanProgressPayload";
import { useConnectionStore } from "@/stores/connectionStore";
import { useDeviceStore } from "@/stores/deviceStore";
import { useHelpStore } from "@/stores/helpStore";
import { useMissingDevicesStore } from "@/stores/missingDevicesStore";
import { useSavedDevicesStore } from "@/stores/savedDevicesStore";
import { DashboardLockButton } from "./DashboardLockButton";
import { DeviceCard } from "./DeviceCard";
import { DeviceSourceSummary } from "./DeviceSourceSummary";
import { MissingDeviceCard } from "./MissingDeviceCard";
import { MissingDevicesBanner } from "./MissingDevicesBanner";
import { OperatingHoursSummary } from "./OperatingHoursSummary";
import { SavedDevicesEditor } from "./SavedDevicesEditor";
import { ScanDialog } from "./ScanDialog";
import { SummaryStrip } from "./SummaryStrip";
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
  const savingList = useSavedDevicesStore((state) => state.saving);
  const retryState = useMissingDevicesStore((state) => state);
  const hasSavedList = savedList !== null;
  const openHelp = useHelpStore((state) => state.open);
  const attentionCueId = useId();
  const attention = savedListAttention(
    { loaded: savedDevicesLoaded, loadError, list: savedList },
    t,
  );

  const rows = useMemo(
    () => mergeDashboardDevices(savedList?.devices ?? null, devices, order),
    [savedList, devices, order],
  );
  // A saved device the running scan has not reached yet is not "missing" — the roster is only
  // replaced when the scan finishes. Until then show only rows with a device, so the banner,
  // placeholder cards and 응답 없음 count wait for the scan's verdict.
  const visibleRows = useMemo(
    () => (isScanning ? rows.filter((row) => row.device) : rows),
    [rows, isScanning],
  );
  const summary = useMemo(
    () =>
      summarizeMerge(
        visibleRows,
        lastScan ? { startId: lastScan.startId, endId: lastScan.endId } : null,
      ),
    [visibleRows, lastScan],
  );
  const deviceSummary = useMemo(() => summarizeDevices(visibleRows), [visibleRows]);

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

  useTauriEvent<ScanProgressPayload>(DEVICE_SCAN_PROGRESS_EVENT, (payload) => {
    useDeviceStore.getState().applyScanProgress(payload);
  });

  useTauriEvent<ScanLogPayload>(DEVICE_SCAN_LOG_EVENT, (payload) => {
    useDeviceStore.getState().appendScanLog({
      id: payload.id,
      phase: payload.phase,
      message: payload.message,
      elapsedMs: payload.elapsedMs,
    });
  });

  const skeletonCount = scanProgress?.total ?? 0;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <h1 className="text-lg font-semibold">{t("Dashboard_Devices.Text")}</h1>
        <HelpButton screenKey="dashboard" />
        <Button
          disabled={isScanning}
          pending={isScanning}
          icon={<Search size={14} aria-hidden="true" />}
          onClick={() => setScanDialogOpen(true)}
        >
          {t("Dashboard_Scan.Label")}
        </Button>
        <Button
          variant="outline"
          className="whitespace-nowrap"
          disabled={order.length === 0 || isScanning || savingList}
          onClick={() =>
            void useSavedDevicesStore.getState().saveFromScan(order.map((id) => devices[id]))
          }
        >
          {t("SavedDevices_SaveFromScan")}
        </Button>
        {/* While the list is missing or its names break the 오브제이름_넘버_구분문자 rule, the button
            takes the caution tint and points at the callout below that says why (not colour alone). */}
        <Button
          variant="outline"
          className={cn(
            "whitespace-nowrap",
            attention !== "none" &&
              "border-[var(--callout-caution-border)] bg-[var(--conn-caution-bg)] font-semibold text-foreground",
          )}
          aria-describedby={attention !== "none" ? attentionCueId : undefined}
          data-attention={attention !== "none" || undefined}
          onClick={() => setEditorOpen(true)}
        >
          {t("SavedDevices_Edit")}
        </Button>
        <DashboardLockButton className="ml-auto" />
      </div>

      {attention !== "none" && (
        <p
          id={attentionCueId}
          data-testid="saved-list-attention"
          className="flex items-start gap-2 rounded-md border-l-4 border-l-[color:var(--callout-caution-border)] bg-[var(--conn-caution-bg)] px-3 py-2 text-sm text-foreground"
        >
          <TriangleAlert size={16} className="mt-0.5 shrink-0 text-[var(--conn-caution-fg)]" aria-hidden="true" />
          <span className="min-w-0 break-words">
            {t(
              attention === "missingList"
                ? "Dashboard_SavedList_Attention_Missing"
                : "Dashboard_SavedList_Attention_Names",
            )}
          </span>
        </p>
      )}

      <OperatingHoursSummary />

      <ScanDialog open={scanDialogOpen} onOpenChange={setScanDialogOpen} />
      <SavedDevicesEditor open={editorOpen} onOpenChange={setEditorOpen} />

      {loadError && (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-[var(--conn-caution-fg)] bg-card px-3 py-2 text-sm text-[var(--conn-caution-fg)]">
          <div className="min-w-0 space-y-1">
            <p>{t("SavedDevices_LoadError", { message: localizeRawErrorMessage(loadError) })}</p>
            <Disclosure summary={t("SavedDevices_LoadErrorDetails")} className="text-xs [&>button]:text-xs">
              <p className="break-all">{loadError}</p>
            </Disclosure>
          </div>
          <Button variant="outline" size="sm" onClick={() => setEditorOpen(true)}>
            {t("SavedDevices_Edit")}
          </Button>
        </div>
      )}

      {/* Status chips and the saved-vs-found line read as one row (t19-c7a); `empty:hidden` drops the wrapper —
          and its slot in the space-y rhythm — when neither renders (DeviceSourceSummary can return null). */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 empty:hidden">
        {visibleRows.length > 0 && <SummaryStrip summary={deviceSummary} />}
        {hasSavedList && !isScanning && <DeviceSourceSummary summary={summary} />}
      </div>
      {summary.missingIds.length > 0 && (
        <MissingDevicesBanner summary={summary} retry={retryState} />
      )}

      {isScanning && <Progress value={scanProgress?.progress ?? 0} />}

      {!connected && !isScanning && visibleRows.length === 0 && (
        <EmptyState
          icon={Usb}
          title={t("Dashboard_Empty_NotConnected_Title")}
          description={t("Dashboard_Empty_NotConnected_Body")}
          primaryAction={{
            label: t("Dashboard_Empty_Connect"),
            onClick: () => navigate("/setup/connection"),
          }}
          secondaryAction={{
            label: t("Dashboard_Empty_Help"),
            onClick: () => openHelp({ screenKey: "setup/connection" }),
          }}
        />
      )}

      {connected && visibleRows.length === 0 && !isScanning && (
        <EmptyState
          icon={Search}
          title={t("Dashboard_Empty_Scan_Title")}
          primaryAction={{
            label: t("Dashboard_Empty_Scan_Action"),
            onClick: () => setScanDialogOpen(true),
          }}
          tips={[
            t("Dashboard_Empty_Scan_TipPower"),
            t("Dashboard_Empty_Scan_TipRange"),
            t("Dashboard_Empty_Scan_TipSave"),
          ]}
        />
      )}

      {isScanning && visibleRows.length === 0 && scanProgress && (
        <EmptyState
          icon={Search}
          title={t("Dashboard_Empty_Scanning", {
            done: scanProgress.scanned,
            total: scanProgress.total,
          })}
        />
      )}

      {/* No dimming while a scan runs (q10-c9-C): opacity-60 took card text to ~2:1. The pulsing
          skeletons show the scan; aria-busy tells assistive tech the list is still filling. */}
      <div
        aria-busy={isScanning || undefined}
        className="grid grid-cols-[repeat(auto-fill,minmax(320px,1fr))] gap-4"
      >
        {visibleRows.map((row) =>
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
              className="h-[160px] animate-pulse rounded-lg border border-border bg-muted"
            />
          ))}
      </div>
    </div>
  );
}
