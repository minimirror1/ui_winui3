import { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Dialog, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { DEVICE_SCAN_PROGRESS_EVENT } from "@/ipc/events";
import { getAppSettings } from "@/ipc/settings";
import type { ScanProgressPayload } from "@/ipc/ScanProgressPayload";
import { useDeviceStore } from "@/stores/deviceStore";

export interface ScanDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * Port of `ScanDialog.xaml` / `ScanDialogViewModel`. Start/end id default to the settings' scan
 * range (`ScanDialogViewModelTests.Constructor_UsesSettingsScanRangeAsInitialValues`); the scan
 * itself is sequential and, like the WinUI original, has **no cancel** — once started it runs to
 * completion even if the dialog is closed early. Creating this dialog is now the dashboard
 * component's job rather than the view model's (`xaml-inventory.md` §12 risk ③).
 */
export function ScanDialog({ open, onOpenChange }: ScanDialogProps) {
  const { t } = useTranslation();
  const [startId, setStartId] = useState(1);
  const [endId, setEndId] = useState(10);
  const isScanning = useDeviceStore((state) => state.isScanning);
  const scanProgress = useDeviceStore((state) => state.scanProgress);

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
      // matching the legacy dialog, which has none either — `ipc/invoke.ts` toasts it instead
      // (Phase 18), and the dashboard just stays empty.
    }
    onOpenChange(false);
  };

  const progress = scanProgress?.progress ?? 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogHeader>
        <DialogTitle>{t("ScanDialog_Title")}</DialogTitle>
      </DialogHeader>

      <div className="min-w-[300px] space-y-4">
        <div className="flex items-center gap-3">
          <label className="flex flex-1 flex-col gap-1 text-xs">
            {t("ScanDialog_StartId")}
            <Input
              type="number"
              value={startId}
              disabled={isScanning}
              onChange={(event) => setStartId(Number(event.target.value))}
            />
          </label>
          <label className="flex flex-1 flex-col gap-1 text-xs">
            {t("ScanDialog_EndId")}
            <Input
              type="number"
              value={endId}
              disabled={isScanning}
              onChange={(event) => setEndId(Number(event.target.value))}
            />
          </label>
        </div>

        <div className="space-y-1">
          <p className="text-right text-xs text-[hsl(var(--muted-foreground))]">
            {Math.round(progress)}%
          </p>
          <Progress value={progress} />
        </div>

        <Button className="w-full" disabled={isScanning} onClick={() => void handleStartScan()}>
          {t("ScanDialog_StartScan")}
        </Button>
      </div>

      <DialogFooter>
        <Button variant="outline" onClick={() => onOpenChange(false)}>
          {t("ScanDialog_Close")}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
