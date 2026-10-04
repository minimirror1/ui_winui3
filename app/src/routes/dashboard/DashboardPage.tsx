import { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { cn } from "@/lib/cn";
import { DEVICE_SCAN_PROGRESS_EVENT } from "@/ipc/events";
import { getAppSettings } from "@/ipc/settings";
import type { ScanProgressPayload } from "@/ipc/ScanProgressPayload";
import { useConnectionStore } from "@/stores/connectionStore";
import { useDeviceStore } from "@/stores/deviceStore";
import { DeviceCard } from "./DeviceCard";
import { useDeviceStatusEvents } from "./useDeviceStatusEvents";

/**
 * Port of `DashboardPage.xaml` / `DashboardViewModel`. The `CommandBar` becomes a plain header
 * row with the scan range inline instead of opening a modal `ScanDialog` (the legacy dialog had
 * no cancel button either, so nothing is lost by dropping the dialog chrome); the `GridView`
 * becomes a responsive CSS grid. `DashboardViewModel.ScanAsync` opened the dialog and read
 * `FoundDevices` back out of it — here the header and the grid both read and write the same
 * `deviceStore` directly, so there is nothing to hand back explicitly.
 */
export default function DashboardRoute() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [startId, setStartId] = useState(1);
  const [endId, setEndId] = useState(10);
  const order = useDeviceStore((state) => state.order);
  const devices = useDeviceStore((state) => state.devices);
  const isScanning = useDeviceStore((state) => state.isScanning);
  const scanProgress = useDeviceStore((state) => state.scanProgress);
  const connected = useConnectionStore((state) => state.status.connected);

  useDeviceStatusEvents();

  useEffect(() => {
    getAppSettings()
      .then((settings) => {
        setStartId(settings.scanStartId);
        setEndId(settings.scanEndId);
      })
      .catch(() => {
        // No Tauri backend (tests / web preview) — keeps the component defaults (1–10).
      });
  }, []);

  useEffect(() => {
    const unlisten = listen<ScanProgressPayload>(DEVICE_SCAN_PROGRESS_EVENT, (event) => {
      useDeviceStore.getState().applyScanProgress(event.payload);
    }).catch(() => undefined);

    return () => {
      void unlisten.then((fn) => fn?.());
    };
  }, []);

  const handleStartScan = async () => {
    try {
      await useDeviceStore.getState().scan(startId, endId);
    } catch {
      // A failed scan (e.g. real mode with no port connected) has no dedicated error UI here,
      // matching the legacy dialog, which had none either — `ipc/invoke.ts` toasts it instead.
    }
  };

  const skeletonCount = scanProgress?.total ?? Math.max(endId - startId + 1, 0);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <h1 className="text-lg font-semibold">{t("Dashboard_Devices.Text")}</h1>
        <label className="flex flex-col gap-1 text-xs">
          {t("ScanDialog_StartId")}
          <Input
            type="number"
            value={startId}
            disabled={isScanning}
            onChange={(event) => setStartId(Number(event.target.value))}
          />
        </label>
        <label className="flex flex-col gap-1 text-xs">
          {t("ScanDialog_EndId")}
          <Input
            type="number"
            value={endId}
            disabled={isScanning}
            onChange={(event) => setEndId(Number(event.target.value))}
          />
        </label>
        <Button disabled={isScanning} onClick={() => void handleStartScan()}>
          {t("Dashboard_Scan.Label")}
        </Button>
      </div>

      {isScanning && <Progress value={scanProgress?.progress ?? 0} />}

      {!connected && !isScanning && order.length === 0 && (
        <div className="space-y-3 rounded-lg border border-[hsl(var(--border))] p-6 text-center">
          <p className="text-sm text-[hsl(var(--muted-foreground))]">
            {t("Dashboard_Empty_NotConnected")}
          </p>
          <Button onClick={() => navigate("/settings")}>{t("Dashboard_Empty_Connect")}</Button>
        </div>
      )}

      {connected && order.length === 0 && !isScanning && (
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
        {order.map((id) => (
          <DeviceCard key={id} device={devices[id]} />
        ))}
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
