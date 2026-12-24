import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { RefreshCw } from "lucide-react";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { BAUD_RATES } from "@/lib/baudRates";
import { setVirtualMode } from "@/ipc/settings";
import { useConnectionStore, type LinkKind } from "@/stores/connectionStore";
import { ConnectErrorBlock } from "./ConnectErrorBlock";
import { announceConnected } from "./connectFeedback";
import { onOpenConnectionPanel } from "./connectionPanelEvents";
import { boardState, portLabel } from "./linkState";
import { useSerialConnection } from "./useSerialConnection";

const RECENT_PORTS_KEY = "acc:recentPorts";
const MAX_RECENT_PORTS = 5;

/** Guards against corrupt/foreign JSON in `acc:recentPorts` — any parse failure reads as empty. */
function readRecentPorts(): string[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(RECENT_PORTS_KEY) ?? "[]");
    return Array.isArray(parsed)
      ? parsed.filter((entry): entry is string => typeof entry === "string")
      : [];
  } catch {
    return [];
  }
}

/** Most-recent-first, de-duplicated, capped at `MAX_RECENT_PORTS`. */
function pushRecentPort(port: string): string[] {
  const next = [port, ...readRecentPorts().filter((existing) => existing !== port)].slice(
    0,
    MAX_RECENT_PORTS,
  );
  localStorage.setItem(RECENT_PORTS_KEY, JSON.stringify(next));
  return next;
}

/**
 * Port of `MainWindow.xaml:76-164`'s connection Flyout — now opened from the operator status bar
 * (`shell/TitleBar.tsx`) instead of the nav rail. The trigger *is* the status bar's connection
 * line (`COM3 연결됨`, baud rate in its tooltip; or disconnected), and the dropdown anchors below it
 * (`top-full`, since the title bar sits at the window's top edge, unlike the old bottom-anchored rail
 * popover).
 * `openConnectionPanel()` (`shell/connectionPanelEvents.ts`) lets other spots (an auto-connect failure,
 * etc.) open this same panel, so there is only one connect surface in the app. Baud rate
 * (`lib/baudRates.ts`, previously Settings-only) and recent ports (frontend-only, `localStorage`)
 * live here too — the Settings page now only links to this panel instead of duplicating the form.
 * Status is refreshed on mount and whenever the panel opens, so it picks up a connection made
 * elsewhere the next time it is opened.
 */
export function ConnectionPanel() {
  const { t } = useTranslation();
  const {
    ports,
    status,
    connecting,
    baudRate,
    refreshPorts,
    refreshStatus,
    connect,
    disconnect,
    clearError,
    setBaudRate,
  } = useSerialConnection();
  const portDescriptions = useConnectionStore((state) => state.portDescriptions);
  const [open, setOpen] = useState(false);
  const [linkKind, setLinkKind] = useState<LinkKind>("xbee");
  const [selectedPort, setSelectedPort] = useState("");
  const [manualPort, setManualPort] = useState("");
  const [virtualMode, setVirtualModeState] = useState(false);
  const [recentPorts, setRecentPorts] = useState<string[]>(() => readRecentPorts());
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const popoverId = useId();

  useEffect(() => {
    void refreshStatus().then((next) => {
      if (!next) return;
      setVirtualModeState(next.virtualMode);
      setLinkKind(next.linkKind ?? "xbee");
      setSelectedPort((current) => current || next.port || "");
      if (next.baudRate) {
        setBaudRate(next.baudRate);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one-time status read on mount; store actions are stable
  }, []);

  useEffect(() => {
    if (!open) return;
    void refreshPorts();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refresh only when the panel opens
  }, [open]);

  useEffect(
    () =>
      onOpenConnectionPanel((initialPort) => {
        if (initialPort) {
          setSelectedPort(initialPort);
        }
        setOpen(true);
      }),
    [],
  );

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

  useEffect(() => {
    if (!open) return;
    popoverRef.current
      ?.querySelector<HTMLElement>(
        "button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex='-1'])",
      )
      ?.focus();
  }, [open]);

  // Capture phase, so this runs before `StopAllButton`'s bubble-phase `document` listener: Escape
  // with the popover open only closes the popover (`preventDefault` tells stop-all to stand down),
  // and the next Escape opens the stop-all confirm. A modal dialog above keeps its own Escape.
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      event.preventDefault();
      setOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener("keydown", handleKeyDown, true);
    return () => document.removeEventListener("keydown", handleKeyDown, true);
  }, [open]);

  const handleConnectToggle = async () => {
    if (status.connected) {
      await disconnect();
      return;
    }
    const trimmedManualPort = manualPort.trim();
    const port = trimmedManualPort || selectedPort;
    const next = await connect(port, baudRate, virtualMode, linkKind);
    if (next) {
      announceConnected(next, port.trim());
    }
    if (next && port.trim()) {
      setRecentPorts(pushRecentPort(port.trim()));
    }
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
  const board = boardState(status);

  return (
    <div className="relative" ref={containerRef}>
      <Button
        ref={triggerRef}
        variant="ghost"
        size="chip"
        onClick={() => setOpen((current) => !current)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? popoverId : undefined}
        className={cn(board === "silent" && "text-[var(--conn-critical)]")}
        title={
          board
            ? `${status.port} · ${t(`LinkState_${board}`)} · ${status.baudRate}bps`
            : status.connected
              ? t("StatusBar_ConnectedTitle", { port: status.port, baud: status.baudRate })
              : t("Status_Disconnected")
        }
      >
        {board
          ? t(`StatusBar_Board_${board}`, { port: status.port })
          : status.connected
            ? t("StatusBar_ConnectedPort", { port: status.port })
            : t("StatusBar_Disconnected")}
      </Button>

      {open && (
        <div
          ref={popoverRef}
          id={popoverId}
          role="dialog"
          aria-label={t("ConnectionPopover_Title")}
          // Sits inside the title bar's drag region; its labels and padding must not drag the window.
          data-tauri-drag-region="false"
          className={cn(
            "absolute top-full right-0 z-50 mt-2 w-64 space-y-3 rounded-lg",
            // Own foreground too: the status bar around it sets an inline `--status-offline` grey
            // while disconnected, which the labels, port select and its options would inherit.
            "border border-border bg-background p-3 text-foreground shadow-lg",
          )}
        >
          <h2 className="text-sm font-semibold">{t("ConnectionPopover_Title")}</h2>

          <div className="space-y-1">
            <span className="text-xs text-muted-foreground">
              {t("Port_Header.Header")}
            </span>
            <div className="flex items-center gap-2">
              <Select
                aria-label={t("Port_Header.Header")}
                value={selectedPort}
                onChange={(event) => {
                  setSelectedPort(event.target.value);
                  clearError();
                }}
                disabled={virtualMode}
                className="flex-1"
              >
                {ports.length === 0 && <option value="">—</option>}
                {ports.map((port) => (
                  <option key={port} value={port}>
                    {portLabel(port, portDescriptions)}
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
              onChange={(event) => {
                setManualPort(event.target.value);
                clearError();
              }}
              className="w-full"
            />
            {recentPorts.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {recentPorts.map((port) => (
                  <Button
                    key={port}
                    variant="outline"
                    size="xs"
                    onClick={() => {
                      setSelectedPort(port);
                      clearError();
                    }}
                  >
                    {port}
                  </Button>
                ))}
              </div>
            )}
          </div>

          <div className="space-y-1">
            <span className="text-xs text-muted-foreground">
              {t("LinkKind_Header")}
            </span>
            <Select
              aria-label={t("LinkKind_Header")}
              value={linkKind}
              onChange={(event) => {
                setLinkKind(event.target.value === "direct" ? "direct" : "xbee");
                clearError();
              }}
              disabled={virtualMode}
              className="w-full"
            >
              <option value="xbee">{t("LinkKind_Xbee")}</option>
              <option value="direct">{t("LinkKind_Direct")}</option>
            </Select>
          </div>

          <div className="space-y-1">
            <span className="text-xs text-muted-foreground">
              {t("BaudRate_Header.Header")}
            </span>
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
          </div>

          <div className="flex items-center justify-between gap-4">
            <div>
              <span className="text-sm">{t("VirtualMode_Header.Header")}</span>
              <p className="text-xs text-muted-foreground">
                {t("VirtualMode_Desc.Text")}
              </p>
            </div>
            <Switch
              checked={virtualMode}
              onCheckedChange={(enabled) => void handleVirtualModeChange(enabled)}
              aria-label={t("VirtualMode_Header.Header")}
            />
          </div>

          <div className="flex items-center justify-between gap-4 pt-1">
            <span className={cn("text-sm", board === "silent" && "text-[var(--conn-critical)]")}>
              {board ? t(`LinkState_${board}`) : status.connected ? t("Status_Connected") : t("Status_Disconnected")}
            </span>
            <Button
              type="button"
              onClick={() => void handleConnectToggle()}
              disabled={connecting || !canConnect}
            >
              {status.connected ? t("Disconnect_Button") : t("Connect_Text")}
            </Button>
          </div>

          <ConnectErrorBlock
            onConnected={({ port }) => {
              if (port.trim()) setRecentPorts(pushRecentPort(port.trim()));
            }}
          />
        </div>
      )}
    </div>
  );
}
