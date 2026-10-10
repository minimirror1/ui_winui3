import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/disclosure";
import { Switch } from "@/components/ui/switch";
import { getAppSettings, pingPayloadPreview, settingsOpenFile, settingsOpenFolder } from "@/ipc/settings";
import { useSerialMonitorStore } from "@/stores/serialMonitorStore";
import { Field } from "./Field";

/**
 * Developer/support items folded behind 고급 — settings file shortcuts (moved from the page
 * header), the virtual-traffic toggle (moved from [`AppSection`]), and the PING payload preview
 * (moved from `CommunicationSection`). Because the preview's inputs (country code/time zone) no
 * longer live here, it re-fetches `getAppSettings()` on mount instead of watching them live — it
 * refreshes each time 고급 is opened rather than on every keystroke.
 */
export function AdvancedSection() {
  const { t } = useTranslation();
  const isDemoEnabled = useSerialMonitorStore((state) => state.isDemoEnabled);
  const setDemoEnabled = useSerialMonitorStore((state) => state.setDemoEnabled);
  const [preview, setPreview] = useState({ text: "", payloadHex: "" });

  useEffect(() => {
    getAppSettings()
      .then((settings) => pingPayloadPreview(settings.pingCountryCode, settings.pingTimeZoneId))
      .then(setPreview)
      .catch(() => {
        // No Tauri backend (tests / web preview) — leaves the empty preview on screen.
      });
  }, []);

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
