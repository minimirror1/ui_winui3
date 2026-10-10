import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/disclosure";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  getAppSettings,
  pingPayloadPreview,
  settingsOpenFile,
  settingsOpenFolder,
  settingsPatch,
} from "@/ipc/settings";
import { useSerialMonitorStore } from "@/stores/serialMonitorStore";
import { Field } from "./Field";

/** `Math.Clamp(Math.Round(value, 1), 0.1, 60)` — `OnResponseTimeoutSecondsChanged`/`OnPingIntervalSecondsChanged`. */
function clampSeconds(value: number): number {
  if (!Number.isFinite(value)) {
    return 0.1;
  }
  return Math.min(60, Math.max(0.1, Math.round(value * 10) / 10));
}

/**
 * Developer/support items folded behind 고급 — settings file shortcuts (moved from the page
 * header), the response timeout/periodic PING/PING interval and payload preview, and the
 * virtual-traffic toggle (moved from [`AppSection`]). The timing fields and the preview all moved
 * from the former Communication section; because the preview's inputs (country code/time zone)
 * no longer live here, it re-fetches `getAppSettings()` on mount instead of watching them live —
 * it refreshes each time 고급 is opened rather than on every keystroke.
 */
export function AdvancedSection() {
  const { t } = useTranslation();
  const isDemoEnabled = useSerialMonitorStore((state) => state.isDemoEnabled);
  const setDemoEnabled = useSerialMonitorStore((state) => state.setDemoEnabled);
  const [preview, setPreview] = useState({ text: "", payloadHex: "" });
  const [responseTimeoutSeconds, setResponseTimeoutSeconds] = useState(2.0);
  const [isPeriodicPingEnabled, setIsPeriodicPingEnabled] = useState(true);
  const [pingIntervalSeconds, setPingIntervalSeconds] = useState(5.0);

  useEffect(() => {
    getAppSettings()
      .then((settings) => {
        setResponseTimeoutSeconds(settings.responseTimeoutSeconds);
        setIsPeriodicPingEnabled(settings.isPeriodicPingEnabled);
        setPingIntervalSeconds(settings.pingIntervalSeconds);
        return pingPayloadPreview(settings.pingCountryCode, settings.pingTimeZoneId);
      })
      .then(setPreview)
      .catch(() => {
        // No Tauri backend (tests / web preview) — leaves the empty preview on screen.
      });
  }, []);

  const persist = (patch: Parameters<typeof settingsPatch>[0]) => {
    void settingsPatch(patch).catch(() => {
      // No Tauri backend — the UI already reflects the locally clamped value.
    });
  };

  const commitResponseTimeout = () => {
    const clamped = clampSeconds(responseTimeoutSeconds);
    setResponseTimeoutSeconds(clamped);
    persist({ responseTimeoutSeconds: clamped });
  };

  const commitPingInterval = () => {
    const clamped = clampSeconds(pingIntervalSeconds);
    setPingIntervalSeconds(clamped);
    persist({ pingIntervalSeconds: clamped });
  };

  const handlePeriodicPingChange = (enabled: boolean) => {
    setIsPeriodicPingEnabled(enabled);
    persist({ isPeriodicPingEnabled: enabled });
  };

  return (
    <Disclosure summary={t("Settings_Advanced_Header")}>
      <div className="space-y-4 pt-3">
        <p className="text-xs text-[hsl(var(--muted-foreground))]">{t("Settings_Advanced_Desc")}</p>

        <div className="space-y-2">
          <p className="text-xs font-medium">{t("Settings_Advanced_SettingsFile")}</p>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() =>
                void settingsOpenFolder().catch(() => {
                  // `ipc/invoke.ts` already toasted this (Phase 18) — just keep the click handler
                  // from becoming an unhandled rejection.
                })
              }
            >
              {t("OpenSettingsFolder_Button")}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() =>
                void settingsOpenFile().catch(() => {
                  // `ipc/invoke.ts` already toasted this (Phase 18) — just keep the click handler
                  // from becoming an unhandled rejection.
                })
              }
            >
              {t("OpenSettingsFile_Button")}
            </Button>
          </div>
        </div>

        <Field label={t(isDemoEnabled ? "SerialMonitor_Demo_On" : "SerialMonitor_Demo_Off")}>
          <Switch
            checked={isDemoEnabled}
            onCheckedChange={(enabled) => void setDemoEnabled(enabled).catch(() => undefined)}
            aria-label={t(isDemoEnabled ? "SerialMonitor_Demo_On" : "SerialMonitor_Demo_Off")}
          />
        </Field>

        <Field
          label={t("ResponseTimeout_Header.Header")}
          description={t("ResponseTimeout_Desc.Text")}
        >
          <Input
            type="number"
            step={0.1}
            min={0.1}
            max={60}
            aria-label={t("ResponseTimeout_Header.Header")}
            value={responseTimeoutSeconds}
            onChange={(event) => setResponseTimeoutSeconds(Number(event.target.value))}
            onBlur={commitResponseTimeout}
            className="w-28"
          />
        </Field>

        <Field label={t("PeriodicPing_Header.Header")} description={t("PeriodicPing_Desc.Text")}>
          <Switch
            checked={isPeriodicPingEnabled}
            onCheckedChange={handlePeriodicPingChange}
            aria-label={t("PeriodicPing_Header.Header")}
          />
        </Field>

        <Field label={t("PingInterval_Header.Header")} description={t("PingInterval_Desc.Text")}>
          <Input
            type="number"
            step={0.1}
            min={0.1}
            max={60}
            aria-label={t("PingInterval_Header.Header")}
            value={pingIntervalSeconds}
            onChange={(event) => setPingIntervalSeconds(Number(event.target.value))}
            onBlur={commitPingInterval}
            className="w-28"
          />
        </Field>

        <div className="space-y-1 rounded-md border border-[hsl(var(--border))] p-3">
          <p className="text-xs font-medium">{t("PingPreview_Header.Header")}</p>
          <p className="text-xs text-[hsl(var(--muted-foreground))]">{preview.text}</p>
          <p className="font-mono text-xs text-[hsl(var(--muted-foreground))]">
            payload: {preview.payloadHex}
          </p>
        </div>
      </div>
    </Disclosure>
  );
}
