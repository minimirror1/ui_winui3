import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { getAppSettings, setLastPortAutoConnect, setVirtualMode } from "@/ipc/settings";
import { listSerialPorts, serialConnect, serialDisconnect, serialStatus } from "@/ipc/serial";
import type { SerialConnectionStatus } from "@/ipc/SerialConnectionStatus";

/** `SettingsViewModel.AvailableBaudRates`. */
const BAUD_RATES = [9600, 14400, 19200, 38400, 57600, 115200];

const INITIAL_STATUS: SerialConnectionStatus = {
  connected: false,
  port: null,
  baudRate: null,
  virtualMode: false,
};

/**
 * First real settings screen (Phase 9a) — port/baud/auto-connect/virtual-mode + connect toggle
 * from `SettingsPage.xaml`'s Connection section (`SettingsViewModel.ConnectCoreAsync`). The
 * remaining sections (communication/ping/theme/language — `migration-plan.md` §4.2 item 8) land
 * with the full settings screen later.
 */
export default function SettingsRoute() {
  const { t } = useTranslation();
  const [ports, setPorts] = useState<string[]>([]);
  const [selectedPort, setSelectedPort] = useState("");
  const [baudRate, setBaudRate] = useState(115_200);
  const [virtualMode, setVirtualModeState] = useState(false);
  const [autoConnect, setAutoConnect] = useState(false);
  const [status, setStatus] = useState<SerialConnectionStatus>(INITIAL_STATUS);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refreshPorts = async () => {
    try {
      const names = await listSerialPorts();
      setPorts(names);
      setSelectedPort((current) => current || names[0] || "");
    } catch {
      setPorts([]);
    }
  };

  useEffect(() => {
    void refreshPorts();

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

    serialStatus()
      .then(setStatus)
      .catch(() => {
        // Same fallback as above.
      });
  }, []);

  const handleConnectToggle = async () => {
    setError(null);
    setConnecting(true);
    try {
      const next = status.connected
        ? await serialDisconnect()
        : await serialConnect({ port: selectedPort, baudRate, virtualMode });
      setStatus(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setConnecting(false);
    }
  };

  const handleVirtualModeChange = async (enabled: boolean) => {
    setVirtualModeState(enabled);
    try {
      await setVirtualMode(enabled);
    } catch {
      // No Tauri backend — the UI toggle above already reflects the choice.
    }
  };

  const handleAutoConnectChange = async (enabled: boolean) => {
    setAutoConnect(enabled);
    try {
      await setLastPortAutoConnect(enabled);
    } catch {
      // No Tauri backend — the UI toggle above already reflects the choice.
    }
  };

  const canConnect = status.connected || virtualMode || Boolean(selectedPort);

  return (
    <div className="max-w-2xl space-y-6">
      <h1 className="text-lg font-semibold">{t("Settings_Title.Text")}</h1>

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
              ⟳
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
          <span className="text-sm">
            {status.connected ? t("Status_Connected") : t("Status_Disconnected")}
          </span>
          <Button
            type="button"
            onClick={() => void handleConnectToggle()}
            disabled={connecting || !canConnect}
          >
            {status.connected ? t("Disconnect_Button") : t("Connect_Text")}
          </Button>
        </div>

        {error && <p className="text-sm text-red-500">{error}</p>}
      </section>
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <span className="text-sm">{label}</span>
      {children}
    </div>
  );
}
