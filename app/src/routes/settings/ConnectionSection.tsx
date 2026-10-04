import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { BAUD_RATES } from "@/lib/baudRates";
import { getAppSettings, setLastPortAutoConnect } from "@/ipc/settings";
import { openConnectionPanel } from "@/shell/connectionPanel";
import { useConnectionStore } from "@/stores/connectionStore";
import { Field } from "./Field";

/**
 * Port of `SettingsPage.xaml`'s Connection section (`SettingsViewModel.ConnectCoreAsync`) — now
 * just baud rate and last-port auto-connect, the two fields that stay Settings-only. Port
 * selection, virtual mode, and the connect/disconnect toggle moved to the status bar's
 * `shell/ConnectionPanel.tsx` (opened here via `openConnectionPanel()`), so there is a single
 * connect surface instead of two. Baud rate lives in `stores/connectionStore.ts` so this page and
 * the panel share one value instead of each tracking its own; it still seeds from
 * `getAppSettings()` on mount, and auto-connect still persists through `setLastPortAutoConnect`,
 * same as before.
 */
export function ConnectionSection() {
  const { t } = useTranslation();
  const error = useConnectionStore((state) => state.error);
  const baudRate = useConnectionStore((state) => state.baudRate);
  const setBaudRate = useConnectionStore((state) => state.setBaudRate);

  const [autoConnect, setAutoConnect] = useState(false);

  useEffect(() => {
    getAppSettings()
      .then((settings) => {
        setAutoConnect(settings.isLastPortAutoConnectEnabled);
        setBaudRate(settings.lastBaudRate || 115_200);
      })
      .catch(() => {
        // No Tauri backend (tests / web preview) — form keeps its component-local defaults.
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleAutoConnectChange = async (enabled: boolean) => {
    setAutoConnect(enabled);
    try {
      await setLastPortAutoConnect(enabled);
    } catch {
      // `ipc/invoke.ts` already toasted this (Phase 18) — the UI toggle above already reflects
      // the choice regardless.
    }
  };

  return (
    <section className="space-y-4 rounded-lg border border-[hsl(var(--border))] p-4">
      <h2 className="text-sm font-semibold">{t("Section_Connection.Text")}</h2>

      <Field label={t("Port_Header.Header")}>
        <Button type="button" aria-label={t("Connect_Text")} onClick={openConnectionPanel}>
          {t("Connect_Text")}
        </Button>
      </Field>

      <Field label={t("BaudRate_Header.Header")}>
        <Select
          aria-label={t("BaudRate_Header.Header")}
          value={baudRate}
          onChange={(event) => setBaudRate(Number(event.target.value))}
        >
          {BAUD_RATES.map((rate) => (
            <option key={rate} value={rate}>
              {rate}
            </option>
          ))}
        </Select>
      </Field>

      <Field
        label={t("LastPortAutoConnect_Header.Header")}
        description={t("LastPortAutoConnect_Desc.Text")}
      >
        <Switch
          checked={autoConnect}
          onCheckedChange={(enabled) => void handleAutoConnectChange(enabled)}
          aria-label={t("LastPortAutoConnect_Header.Header")}
        />
      </Field>

      {error && <p className="text-sm text-[var(--conn-critical)]">{error}</p>}
    </section>
  );
}
