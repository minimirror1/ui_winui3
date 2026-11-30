import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Input } from "@/components/ui/input";
import { getAppSettings, settingsPatch } from "@/ipc/settings";
import { Field } from "./Field";
import { SETTINGS_CARD } from "./card";

/** `SettingsService.MinScanId`/`MaxScanId`. */
const MIN_SCAN_ID = 1;
const MAX_SCAN_ID = 254;

function clampScanId(value: number): number {
  if (!Number.isFinite(value)) {
    return MIN_SCAN_ID;
  }
  return Math.min(MAX_SCAN_ID, Math.max(MIN_SCAN_ID, Math.round(value)));
}

/**
 * Scan range (`SettingsPage.xaml:187-211`) — extracted from the former Communication section
 * onto the Connection tab (§A2), since it is the range the dashboard's scan dialog uses.
 */
export function ScanRangeField() {
  const { t } = useTranslation();
  const [scanStartId, setScanStartId] = useState(1);
  const [scanEndId, setScanEndId] = useState(10);

  useEffect(() => {
    getAppSettings()
      .then((settings) => {
        setScanStartId(settings.scanStartId);
        setScanEndId(settings.scanEndId);
      })
      .catch(() => {
        // No Tauri backend (tests / web preview) — form keeps its component-local defaults.
      });
  }, []);

  const commitScanRange = (nextStart: number, nextEnd: number) => {
    const clampedStart = clampScanId(nextStart);
    const clampedEnd = clampScanId(nextEnd);
    const normalizedStart = Math.min(clampedStart, clampedEnd);
    const normalizedEnd = Math.max(clampedStart, clampedEnd);
    setScanStartId(normalizedStart);
    setScanEndId(normalizedEnd);
    void settingsPatch({ scanStartId: normalizedStart, scanEndId: normalizedEnd }).catch(() => {
      // No Tauri backend — the UI already reflects the locally clamped value.
    });
  };

  return (
    <section className={SETTINGS_CARD}>
      <Field label={t("ScanRange_Header.Header")} htmlFor="scan-start-id">
        <div className="flex items-center gap-2">
          <Input
            id="scan-start-id"
            type="number"
            min={MIN_SCAN_ID}
            max={MAX_SCAN_ID}
            aria-label={t("ScanStartId_Header.Header")}
            value={scanStartId}
            onChange={(event) => setScanStartId(Number(event.target.value))}
            onBlur={() => commitScanRange(scanStartId, scanEndId)}
            className="w-20 tabular-nums"
          />
          <span aria-hidden="true" className="text-muted-foreground">
            –
          </span>
          <Input
            type="number"
            min={MIN_SCAN_ID}
            max={MAX_SCAN_ID}
            aria-label={t("ScanEndId_Header.Header")}
            value={scanEndId}
            onChange={(event) => setScanEndId(Number(event.target.value))}
            onBlur={() => commitScanRange(scanStartId, scanEndId)}
            className="w-20 tabular-nums"
          />
        </div>
      </Field>
    </section>
  );
}
