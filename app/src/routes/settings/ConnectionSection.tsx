import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { BAUD_RATES } from "@/lib/baudRates";
import { getAppSettings, setLastPortAutoConnect } from "@/ipc/settings";
import { ConnectErrorBlock } from "@/shell/ConnectErrorBlock";
import { openConnectionPanel } from "@/shell/connectionPanelEvents";
import { boardState, portLabel } from "@/shell/linkState";
import { useConnectionStore } from "@/stores/connectionStore";
import { Field } from "./Field";
import { SETTINGS_CARD, SETTINGS_ROWS } from "./card";

/**
 * Port of `SettingsPage.xaml`'s Connection section (`SettingsViewModel.ConnectCoreAsync`) — baud
 * rate, last-port auto-connect, and a port name/selector so the current port is visible without
 * opening the panel. Virtual mode and the actual connect/disconnect toggle stay on the status
 * bar's `shell/ConnectionPanel.tsx`: the 연결 button here just opens that panel (via
 * `openConnectionPanel(selectedPort)`), so there is still a single connect surface. `ports` and
 * `status` come from the same `stores/connectionStore.ts` the panel reads, so a connection made
 * on either screen shows up on both. Baud rate lives there too so this page and the panel share
 * one value instead of each tracking its own; it still seeds from `getAppSettings()` on mount,
 * and auto-connect still persists through `setLastPortAutoConnect`, same as before.
 */
export function ConnectionSection() {
  const { t } = useTranslation();
  const clearError = useConnectionStore((state) => state.clearError);
  const baudRate = useConnectionStore((state) => state.baudRate);
  const setBaudRate = useConnectionStore((state) => state.setBaudRate);
  const ports = useConnectionStore((state) => state.ports);
  const portDescriptions = useConnectionStore((state) => state.portDescriptions);
  const status = useConnectionStore((state) => state.status);
  const refreshPorts = useConnectionStore((state) => state.refreshPorts);
  const refreshStatus = useConnectionStore((state) => state.refreshStatus);

  // Mirrors `AppSettings::default()` — on by default (intentional divergence from WinUI's off).
  const [autoConnect, setAutoConnect] = useState(true);
  const [selectedPort, setSelectedPort] = useState("");
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    getAppSettings()
      .then((settings) => {
        setAutoConnect(settings.isLastPortAutoConnectEnabled);
        setBaudRate(settings.lastBaudRate || 115_200);
      })
      .catch(() => {
        // No Tauri backend (tests / web preview) — form keeps its component-local defaults.
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one-time settings load on mount; the setters are stable
  }, []);

  // Default the port selection to the connected port, else `lastComPort`, else the first
  // enumerated port — all three are fetched together so the priority is resolved once, not
  // raced across `refreshStatus`/`refreshPorts`/`getAppSettings` resolving in whatever order.
  useEffect(() => {
    void Promise.all([getAppSettings().catch(() => null), refreshStatus(), refreshPorts()]).then(
      ([settings, connStatus, portNames]) => {
        const defaultPort =
          connStatus?.connected && connStatus.port
            ? connStatus.port
            : settings?.lastComPort || portNames[0] || "";
        setSelectedPort((current) => current || defaultPort);
      },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- default port resolved once on mount; store actions are stable
  }, []);

  const handleRefreshPorts = async () => {
    setRefreshing(true);
    try {
      const portNames = await refreshPorts();
      setSelectedPort((current) => current || portNames[0] || "");
    } finally {
      setRefreshing(false);
    }
  };

  const handleAutoConnectChange = async (enabled: boolean) => {
    setAutoConnect(enabled);
    try {
      await setLastPortAutoConnect(enabled);
    } catch {
      // `ipc/invoke.ts` already toasted this (Phase 18) — the UI toggle above already reflects
      // the choice regardless.
    }
  };

  // A connected or saved port that the enumerator did not return (e.g. a virtual device path)
  // still has to appear as an option, or the native <select> silently falls back to whichever
  // option happens to be first.
  const portOptions = selectedPort && !ports.includes(selectedPort) ? [selectedPort, ...ports] : ports;
  const board = boardState(status);

  return (
    <section className={SETTINGS_CARD}>
      <h2 className="text-sm font-semibold">{t("Section_Connection.Text")}</h2>

      <div className={SETTINGS_ROWS}>
        <Field
          label={t("Port_Header.Header")}
          htmlFor="connection-section-port"
          description={
            status.connected
              ? `${board ? `${status.port} · ${t(`LinkState_${board}`)}` : t("StatusBar_ConnectedPort", { port: status.port })} · ${status.baudRate}bps`
              : t("Status_Disconnected")
          }
        >
          <div className="flex items-center gap-2">
            <Select
              id="connection-section-port"
              aria-label={t("Port_Header.Header")}
              value={selectedPort}
              onChange={(event) => {
                setSelectedPort(event.target.value);
                clearError();
              }}
              className="flex-1"
            >
              {portOptions.length === 0 && <option value="">—</option>}
              {portOptions.map((port) => (
                <option key={port} value={port}>
                  {portLabel(port, portDescriptions)}
                </option>
              ))}
            </Select>
            <Button
              type="button"
              variant="outline"
              onClick={() => void handleRefreshPorts()}
              disabled={refreshing}
              aria-busy={refreshing}
            >
              <RefreshCw size={14} aria-hidden="true" className="mr-1" />
              {t("ConnectionSection_RefreshPorts")}
            </Button>
            <Button
              type="button"
              aria-label={t("Connect_Text")}
              onClick={() => openConnectionPanel(selectedPort)}
            >
              {t("Connect_Text")}
            </Button>
          </div>
          {portOptions.length === 0 && (
            <p className="mt-1 text-xs text-muted-foreground">
              {t("ConnectionSection_NoPortsHint")}
            </p>
          )}
        </Field>

        <Field label={t("BaudRate_Header.Header")}>
          <Select
            aria-label={t("BaudRate_Header.Header")}
            className="w-40"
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
      </div>

      <ConnectErrorBlock />
    </section>
  );
}
