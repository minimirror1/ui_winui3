import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { TroubleshootLink } from "@/components/TroubleshootLink";
import { getAppSettings } from "@/ipc/settings";
import { DEVICE_ID_MAX, DEVICE_ID_MIN, isUnicastDeviceId } from "@/lib/deviceId";
import { describeBackendError } from "@/ipc/backendErrors";
import { SCAN_LINKS, troubleshootingForBackendError } from "@/manual/troubleshootingLinks";
import { useDeviceStore } from "@/stores/deviceStore";
import { useSavedDevicesStore } from "@/stores/savedDevicesStore";
import { captureErrorsInline, useToastStore, type InlineError } from "@/stores/toastStore";
import { InlineAlert } from "@/components/InlineAlert";
import { readCloseOnComplete, writeCloseOnComplete } from "./scanDialogPrefs";
import { formatScanLogLine, formatScanLogText } from "./scanLogFormat";
import type { SavedDeviceDto } from "@/ipc/SavedDeviceDto";

export interface ScanDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * Referentially stable so the `useSavedDevicesStore` selector below never hands back a fresh
 * array when `list` is `null` — a new `[]` literal on every call would make zustand's
 * `useSyncExternalStore` snapshot look changed on every render and loop forever.
 */
const NO_SAVED_DEVICES: SavedDeviceDto[] = [];

/** Strips a leading zero kept from the field's previous value (e.g. "0" + "1" → "01" → "1"). */
function sanitizeIdInput(raw: string): string {
  return raw === "" ? raw : raw.replace(/^0+(?=\d)/, "");
}

/** A range endpoint is valid once it parses as a plain integer naming one device (1–254, not broadcast 255). */
function isValidId(text: string): boolean {
  if (text.trim() === "") {
    return false;
  }
  return isUnicastDeviceId(Number(text));
}

/**
 * Port of the legacy WinUI `ScanDialog` (docs/scan-saved-devices-plan.md §4.4). Owns the range
 * inputs (seeded from `getAppSettings()` once) and the "완료 시 닫기" preference
 * (`scanDialogPrefs.ts`); the scan itself lives in `deviceStore.scan`, and the dashboard's own
 * inline `Progress` shows it regardless of whether this dialog is open.
 *
 * While a scan runs, "검색 취소" stops it before its next ping (`deviceStore.cancelScan` →
 * `device_scan_cancel`), which frees the serial port. Closing the dialog mid-scan cancels too, but
 * only a scan started from this dialog — a boot scan (`useLastPortAutoConnect`) the operator merely
 * opened the dialog to watch keeps running. A cancelled scan keeps the dashboard list as it was.
 */
export function ScanDialog({ open, onOpenChange }: ScanDialogProps) {
  const { t } = useTranslation();
  const [startText, setStartText] = useState("1");
  const [endText, setEndText] = useState("10");
  const [closeOnComplete, setCloseOnComplete] = useState(() => readCloseOnComplete());
  /** The last Start failure, inline in the dialog; cleared on retry, dismiss and close. */
  const [startError, setStartError] = useState<InlineError | null>(null);
  const isScanning = useDeviceStore((state) => state.isScanning);
  const scanProgress = useDeviceStore((state) => state.scanProgress);
  const scanLog = useDeviceStore((state) => state.scanLog);
  const lastScan = useDeviceStore((state) => state.lastScan);
  const scanCancelRequested = useDeviceStore((state) => state.scanCancelRequested);
  const savedDevices = useSavedDevicesStore((state) => state.list?.devices ?? NO_SAVED_DEVICES);
  const logRef = useRef<HTMLDivElement>(null);
  const seqAtStartRef = useRef<number | null>(null);
  const closeOnCompleteRef = useRef(closeOnComplete);

  const rangeErrorKey = !isValidId(startText) || !isValidId(endText)
    ? "DeviceId_Invalid_Range"
    : Number(startText) > Number(endText)
      ? "ScanDialog_Invalid_RangeOrder"
      : null;
  const isRangeValid = rangeErrorKey === null;
  // The log's own failure lines: a `failed` scan, else per-ID `timeout`/`error` lines.
  const scanTroubleshoot = isScanning
    ? null
    : scanLog.some((entry) => entry.phase === "failed")
      ? SCAN_LINKS.failed
      : scanLog.some((entry) => entry.phase === "timeout" || entry.phase === "error")
        ? SCAN_LINKS.noResponse
        : null;

  useEffect(() => {
    getAppSettings()
      .then((settings) => {
        setStartText(String(settings.scanStartId));
        setEndText(String(settings.scanEndId));
      })
      .catch(() => {
        // No Tauri backend (tests / web preview) — keeps the component defaults (1–10).
      });
  }, []);

  useEffect(() => {
    closeOnCompleteRef.current = closeOnComplete;
  }, [closeOnComplete]);

  useEffect(() => {
    if (logRef.current) {
      logRef.current.scrollTop = logRef.current.scrollHeight;
    }
  }, [scanLog]);

  // Auto-close: fires once, exactly at the moment the scan started from this dialog transitions
  // from running to a newer completion — not on every render, and not when "완료 시 닫기" is
  // toggled afterwards (read via a ref so toggling it alone can't re-trigger this effect and close
  // a dialog that's just sitting on an already-finished scan). A failed scan never auto-closes —
  // the `failed` log line is the error UI the legacy dialog lacked.
  useEffect(() => {
    if (isScanning || !lastScan) {
      return;
    }
    if (seqAtStartRef.current === null || lastScan.seq <= seqAtStartRef.current) {
      return;
    }
    // Consumed: reopening the dialog later, or toggling the checkbox, must not see this same
    // completion and close again.
    seqAtStartRef.current = null;
    if (open && !lastScan.failed && closeOnCompleteRef.current) {
      onOpenChange(false);
    }
  }, [isScanning, lastScan, open, onOpenChange]);

  const handleStart = async () => {
    const seqAtStart = useDeviceStore.getState().lastScan?.seq ?? 0;
    seqAtStartRef.current = seqAtStart;
    setStartError(null);
    try {
      await captureErrorsInline(setStartError, () =>
        useDeviceStore.getState().scan(Number(startText), Number(endText)),
      );
    } catch {
      // `ipc/invoke.ts` raised the error; `captureErrorsInline` put it in `startError` (inline alert below the
      // Start button) and left the strip toast silent, so it is announced once.
    }
    // A cancelled scan does not bump `lastScan.seq`; forget it so a later scan (e.g. a boot scan)
    // cannot be mistaken for this one and auto-close the dialog.
    if ((useDeviceStore.getState().lastScan?.seq ?? 0) === seqAtStart) {
      seqAtStartRef.current = null;
    }
  };

  const handleOpenChange = (next: boolean) => {
    if (!next && useDeviceStore.getState().isScanning && seqAtStartRef.current !== null) {
      void useDeviceStore.getState().cancelScan();
    }
    if (!next) {
      setStartError(null);
    }
    onOpenChange(next);
  };

  const handleCloseOnCompleteChange = (checked: boolean) => {
    setCloseOnComplete(checked);
    writeCloseOnComplete(checked);
  };

  // §10 F3 — removes the most likely cause of a false "missing" report: a saved id outside the
  // configured range.
  const handleRangeFromSaved = () => {
    const ids = savedDevices.map((device) => device.id);
    setStartText(String(Math.min(...ids)));
    setEndText(String(Math.max(...ids)));
  };

  // §10 F2 — the per-ID timings are exactly what gets pasted into a support chat.
  const handleCopyLog = async () => {
    try {
      await writeText(formatScanLogText(scanLog, t));
      useToastStore.getState().show(t("ScanDialog_LogCopied"), { variant: "success" });
    } catch {
      // No Tauri backend (tests / web preview) — nothing to show beyond the attempt.
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange} size="md">
      <DialogHeader>
        <DialogTitle>{t("ScanDialog_Title")}</DialogTitle>
      </DialogHeader>

      <DialogBody className="space-y-3">
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1 text-xs">
            {t("ScanDialog_StartId")}
            <Input
              type="number"
              min={DEVICE_ID_MIN}
              max={DEVICE_ID_MAX}
              value={startText}
              disabled={isScanning}
              onChange={(event) => setStartText(sanitizeIdInput(event.target.value))}
            />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            {t("ScanDialog_EndId")}
            <Input
              type="number"
              min={DEVICE_ID_MIN}
              max={DEVICE_ID_MAX}
              value={endText}
              disabled={isScanning}
              onChange={(event) => setEndText(sanitizeIdInput(event.target.value))}
            />
          </label>
          {/* While a scan runs the primary action itself carries the busy state: spinner + "검색하는 중…" (t19-c16b). */}
          <Button
            icon={<Search size={14} aria-hidden="true" />}
            pending={isScanning}
            disabled={isScanning || !isRangeValid}
            onClick={() => void handleStart()}
          >
            {t(isScanning ? "ScanDialog_Scanning" : "ScanDialog_StartScan")}
          </Button>
          {isScanning && (
            <Button
              variant="outline"
              disabled={scanCancelRequested}
              onClick={() => void useDeviceStore.getState().cancelScan()}
            >
              {t(scanCancelRequested ? "ScanDialog_Cancelling" : "ScanDialog_Cancel")}
            </Button>
          )}
          {savedDevices.length > 0 && (
            <Button variant="ghost" disabled={isScanning} onClick={handleRangeFromSaved}>
              {t("ScanDialog_RangeFromSaved")}
            </Button>
          )}
        </div>

        {startError && (
          <InlineAlert
            error={startError}
            // Scan never opens a port: it fails "not connected" or with a read/write error on the open one
            // (both → the connection-lost item). `detail` is the raw backend text `ipc/invoke.ts` attached.
            link={troubleshootingForBackendError(describeBackendError(startError.detail ?? startError.message))}
            onDismiss={() => setStartError(null)}
          />
        )}

        {rangeErrorKey && <p className="text-sm text-[var(--danger)]">{t(rangeErrorKey)}</p>}

        {scanProgress && (
          // The "38% (3/8)" line rides the shared Progress caption (label row above the bar, also its name).
          <Progress
            value={scanProgress.progress}
            label={t("ScanDialog_ProgressText", {
              percent: Math.round(scanProgress.progress),
              scanned: scanProgress.scanned,
              total: scanProgress.total,
            })}
          />
        )}

        <div ref={logRef} role="log" aria-live="polite" className="h-48 overflow-y-auto wrap-anywhere font-mono text-xs">
          {scanLog.map((entry, index) => (
            <div key={index}>{formatScanLogLine(entry, t)}</div>
          ))}
        </div>
        {/* The inline alert carries its own link for a failed Start; one link per failure. */}
        {scanTroubleshoot && !startError && <TroubleshootLink link={scanTroubleshoot} />}
      </DialogBody>

      <DialogFooter>
        <label className="mr-auto flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={closeOnComplete}
            onChange={(event) => handleCloseOnCompleteChange(event.target.checked)}
          />
          {t("ScanDialog_CloseOnComplete")}
        </label>
        <Button variant="outline" onClick={() => void handleCopyLog()}>
          {t("ScanDialog_CopyLog")}
        </Button>
        <Button variant="outline" onClick={() => handleOpenChange(false)}>
          {t("ScanDialog_Close")}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
