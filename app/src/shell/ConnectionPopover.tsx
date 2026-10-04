import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Plug, RefreshCw, Unplug } from "lucide-react";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { setVirtualMode } from "@/ipc/settings";
import { useSerialConnection } from "./useSerialConnection";

const DEFAULT_BAUD_RATE = 115_200;

/**
 * Port of `MainWindow.xaml:76-164` — the nav rail's connection status button + port Flyout.
 * The commands themselves shipped in Phase 9a (`routes/settings/ConnectionSection.tsx`); this is
 * the quick-connect surface, so it only exposes port + virtual mode, not baud rate — that stays a
 * Settings-page concern. Status is refreshed on mount and whenever the popover opens, so it picks
 * up a connection made from the Settings page the next time it is opened.
 */
export function ConnectionPopover() {
  const { t } = useTranslation();
  const { ports, status, connecting, error, refreshPorts, refreshStatus, connect, disconnect } =
    useSerialConnection();
  const [open, setOpen] = useState(false);
  const [selectedPort, setSelectedPort] = useState("");
  const [manualPort, setManualPort] = useState("");
  const [virtualMode, setVirtualModeState] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    void refreshStatus().then((next) => {
      if (!next) return;
      setVirtualModeState(next.virtualMode);
      setSelectedPort((current) => current || next.port || "");
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!open) return;
    void refreshPorts();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    return () => document.removeEventListener("mousedown", handlePointerDown);
  }, [open]);

  const handleConnectToggle = async () => {
    if (status.connected) {
      await disconnect();
      return;
    }
    const trimmedManualPort = manualPort.trim();
    const port = trimmedManualPort || selectedPort;
    await connect(port, status.baudRate ?? DEFAULT_BAUD_RATE, virtualMode);
  };

  const handleVirtualModeChange = async (enabled: boolean) => {
    setVirtualModeState(enabled);
    try {
      await setVirtualMode(enabled);
    } catch {
      // `ipc/invoke.ts` already toasted this (Phase 18) — the toggle above already reflects the
      // choice regardless.
    }
  };

  const canConnect =
    status.connected || virtualMode || Boolean(selectedPort) || Boolean(manualPort.trim());

  return (
    <div className="relative" ref={containerRef}>
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        aria-label={t("ConnectionPopover_Title")}
        title={status.connected ? t("Status_Connected") : t("Status_Disconnected")}
        className="flex h-9 w-9 items-center justify-center rounded-md text-[hsl(var(--foreground))] opacity-70 hover:bg-[hsl(var(--muted))] hover:opacity-100"
      >
        {status.connected ? (
          <Plug size={16} className="text-[var(--conn-success-fg)]" />
        ) : (
          <Unplug size={16} />
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label={t("ConnectionPopover_Title")}
          className={cn(
            "absolute bottom-full left-0 z-50 mb-2 w-64 space-y-3 rounded-lg",
            "border border-[hsl(var(--border))] bg-[hsl(var(--background))] p-3 shadow-lg",
          )}
        >
          <h2 className="text-sm font-semibold">{t("ConnectionPopover_Title")}</h2>

          <div className="space-y-1">
            <span className="text-xs text-[hsl(var(--muted-foreground))]">
              {t("Port_Header.Header")}
            </span>
            <div className="flex items-center gap-2">
              <Select
                aria-label={t("Port_Header.Header")}
                value={selectedPort}
                onChange={(event) => setSelectedPort(event.target.value)}
                disabled={virtualMode}
                className="flex-1"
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
            <Input
              type="text"
              aria-label={t("ManualPort_Header.Header")}
              placeholder={t("ManualPort_Header.Header")}
              value={manualPort}
              onChange={(event) => setManualPort(event.target.value)}
              className="w-full"
            />
          </div>

          <div className="flex items-center justify-between gap-4">
            <span className="text-sm">{t("VirtualMode_Header.Header")}</span>
            <Switch
              checked={virtualMode}
              onCheckedChange={(enabled) => void handleVirtualModeChange(enabled)}
              aria-label={t("VirtualMode_Header.Header")}
            />
          </div>

          <div className="flex items-center justify-between gap-4 pt-1">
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

          {error && <p className="text-xs text-[var(--conn-critical)]">{error}</p>}
        </div>
      )}
    </div>
  );
}
