import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Plug, RefreshCw, Unplug } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { getAppSettings, setLastPortAutoConnect, setVirtualMode } from "@/ipc/settings";
import { boolToColorBrush } from "@/lib/color";
import { useConnectionStore } from "@/stores/connectionStore";
import { Field } from "./Field";

/** `SettingsViewModel.AvailableBaudRates`. */
const BAUD_RATES = [9600, 14400, 19200, 38400, 57600, 115200];

/**
 * Port of `SettingsPage.xaml`'s Connection section (`SettingsViewModel.ConnectCoreAsync`) —
 * port/baud/auto-connect/virtual-mode + connect toggle. Split out of `routes/settings/index.tsx`
 * once the Communication section landed alongside it (Phase 9g), per the note that had been
 * sitting in `docs/migration-status.md` since Phase 9a. Status/ports/connect/disconnect come from
 * `stores/connectionStore.ts` (Phase 14b) so a connection made here shows up in
 * `shell/ConnectionPopover.tsx` without reopening it, and vice versa; baud rate, auto-connect,
 * and virtual-mode toggling stay local — the popover never exposes them.
 */
export function ConnectionSection() {
  const { t } = useTranslation();
  const ports = useConnectionStore((state) => state.ports);
  const status = useConnectionStore((state) => state.status);
  const connecting = useConnectionStore((state) => state.connecting);
  const error = useConnectionStore((state) => state.error);
  const refreshPorts = useConnectionStore((state) => state.refreshPorts);
  const refreshStatus = useConnectionStore((state) => state.refreshStatus);
  const connect = useConnectionStore((state) => state.connect);
  const disconnect = useConnectionStore((state) => state.disconnect);

  const [selectedPort, setSelectedPort] = useState("");
  const [baudRate, setBaudRate] = useState(115_200);
  const [virtualMode, setVirtualModeState] = useState(false);
  const [autoConnect, setAutoConnect] = useState(false);

  useEffect(() => {
    void refreshPorts().then((names) => {
      setSelectedPort((current) => current || names[0] || "");
    });

    getAppSettings()
      .then((settings) => {
        setVirtualModeState(settings.isVirtualModeEnabled);
        setAutoConnect(settings.isLastPortAutoConnectEnabled);
        setBaudRate(settings.lastBaudRate || 115_200);
        setSelectedPort((current) => current || settings.lastComPort || "");
      })
      .catch(() => {
        // No Tauri backend (tests / web preview) — form keeps its component-local defaults.
      });

    void refreshStatus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleConnectToggle = async () => {
    if (status.connected) {
      await disconnect();
      return;
    }
    await connect(selectedPort, baudRate, virtualMode);
  };

  const handleVirtualModeChange = async (enabled: boolean) => {
    setVirtualModeState(enabled);
    try {
      await setVirtualMode(enabled);
    } catch {
      // `ipc/invoke.ts` already toasted this (Phase 18) — the UI toggle above already reflects
      // the choice regardless.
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

  const canConnect = status.connected || virtualMode || Boolean(selectedPort);

  return (
    <section className="space-y-4 rounded-lg border border-[hsl(var(--border))] p-4">
      <h2 className="text-sm font-semibold">{t("Section_Connection.Text")}</h2>

      <Field label={t("Port_Header.Header")}>
        <div className="flex items-center gap-2">
          <Select
            aria-label={t("Port_Header.Header")}
            value={selectedPort}
            onChange={(event) => setSelectedPort(event.target.value)}
            disabled={virtualMode}
          >
            {ports.length === 0 && <option value="">—</option>}
            {ports.map((port) => (
              <option key={port} value={port}>
                {port}
              </option>
            ))}
          </Select>
          <Button
            type="button"
            variant="outline"
            onClick={() => void refreshPorts()}
            aria-label={t("Refresh_Tooltip.Content")}
            title={t("Refresh_Tooltip.Content")}
          >
            <RefreshCw size={14} aria-hidden="true" />
          </Button>
        </div>
      </Field>

      <Field label={t("BaudRate_Header.Header")}>
        <Select
          aria-label={t("BaudRate_Header.Header")}
          value={baudRate}
          onChange={(event) => setBaudRate(Number(event.target.value))}
          disabled={virtualMode}
        >
          {BAUD_RATES.map((rate) => (
            <option key={rate} value={rate}>
              {rate}
            </option>
          ))}
        </Select>
      </Field>

      <Field label={t("LastPortAutoConnect_Header.Header")}>
        <Switch
          checked={autoConnect}
          onCheckedChange={(enabled) => void handleAutoConnectChange(enabled)}
          aria-label={t("LastPortAutoConnect_Header.Header")}
        />
      </Field>

      <Field label={t("VirtualMode_Header.Header")}>
        <Switch
          checked={virtualMode}
          onCheckedChange={(enabled) => void handleVirtualModeChange(enabled)}
          aria-label={t("VirtualMode_Header.Header")}
        />
      </Field>

      <div className="flex items-center justify-between gap-4 pt-2">
        <span className="inline-flex items-center gap-1.5 rounded bg-[hsl(var(--muted))] px-2 py-1">
          {status.connected ? (
            <Plug size={14} style={{ color: boolToColorBrush(true) }} />
          ) : (
            <Unplug size={14} style={{ color: boolToColorBrush(false) }} />
          )}
          <span className="text-sm">
            {status.connected ? t("Status_Connected") : t("Status_Disconnected")}
          </span>
        </span>
        <Button
          type="button"
          onClick={() => void handleConnectToggle()}
          disabled={connecting || !canConnect}
        >
          {status.connected ? t("Disconnect_Button") : t("Connect_Text")}
        </Button>
      </div>

      {error && <p className="text-sm text-[var(--conn-critical)]">{error}</p>}
    </section>
  );
}
