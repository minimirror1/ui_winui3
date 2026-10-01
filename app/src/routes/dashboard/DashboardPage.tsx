import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { useDeviceStore } from "@/stores/deviceStore";
import { DeviceCard } from "./DeviceCard";
import { ScanDialog } from "./ScanDialog";
import { TimeSyncBadge } from "./TimeSyncBadge";
import { useDeviceStatusEvents } from "./useDeviceStatusEvents";
import { useTimeSyncEvents } from "./useTimeSyncEvents";

/**
 * Port of `DashboardPage.xaml` / `DashboardViewModel`. The `CommandBar` becomes a plain header
 * row; the `GridView` becomes a CSS grid. `DashboardViewModel.ScanAsync` opened `ScanDialog`
 * itself and read its `FoundDevices` back out — here the dialog and the dashboard both read and
 * write the same `deviceStore`, so there is nothing to hand back explicitly.
 */
export default function DashboardRoute() {
  const { t } = useTranslation();
  const [scanOpen, setScanOpen] = useState(false);
  const order = useDeviceStore((state) => state.order);
  const devices = useDeviceStore((state) => state.devices);
  const isScanning = useDeviceStore((state) => state.isScanning);

  useDeviceStatusEvents();
  useTimeSyncEvents();

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Button variant="outline" onClick={() => setScanOpen(true)} disabled={isScanning}>
            {t("Dashboard_Scan.Label")}
          </Button>
          <h1 className="text-lg font-semibold">{t("Dashboard_Devices.Text")}</h1>
        </div>
        <TimeSyncBadge />
      </div>

      {isScanning && <Progress value={0} indeterminate />}

      <div className="flex flex-wrap gap-4">
        {order.map((id) => (
          <DeviceCard key={id} device={devices[id]} />
        ))}
      </div>

      <ScanDialog open={scanOpen} onOpenChange={setScanOpen} />
    </div>
  );
}
