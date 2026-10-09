import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { cn } from "@/lib/cn";
import { useTrafficStore } from "@/stores/trafficStore";
import { useTrafficEvents } from "./useTrafficEvents";

/**
 * Serial / server traffic indicators. Port of `MainWindow.xaml:167-242` minus the 16ms
 * `DispatcherTimer` snapshot loop — `useTrafficStore` flips a flag per event and a CSS
 * `transition-colors` does the fade back to idle. Two stacks, matching WinUI: serial (RX above
 * TX, each its own 180ms `SerialTrafficIndicatorState.ActivityWindow`) and server (status/uplink/
 * downlink, driven by the already-debounced `BackendTrafficState` from the Rust side).
 */
export function RailIndicators() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  useTrafficEvents();
  const serialRxActive = useTrafficStore((state) => state.serialRxActive);
  const serialTxActive = useTrafficStore((state) => state.serialTxActive);
  const serverOnline = useTrafficStore((state) => state.serverOnline);
  const serverUplinkActive = useTrafficStore((state) => state.serverUplinkActive);
  const serverDownlinkActive = useTrafficStore((state) => state.serverDownlinkActive);

  const serverStatusLabel = serverOnline
    ? t("ServerMonitor_Status_Online")
    : t("ServerMonitor_Status_Offline");
  // [EXTRA] the button's own tooltip/aria-label states the click action plus live status; the
  // "Server online" dot nested inside it reuses the exact same text (via `titleOverride`) so
  // hovering the small dot doesn't show a different, English-only tooltip instead.
  const serverButtonTooltip = t("RailIndicators_ServerButton_Tooltip", { status: serverStatusLabel });

  return (
    <div className="flex items-center justify-center gap-3 py-1 text-xs">
      <div className="flex flex-col items-center gap-2" title="Serial activity">
        <span>Serial</span>
        <Dot
          testId="traffic-dot-serial-rx"
          title="Serial RX"
          active={serialRxActive}
          activeColor="var(--traffic-rx-active)"
          label={t("SerialMonitor_Filter_Rx")}
        />
        <Dot
          testId="traffic-dot-serial-tx"
          title="Serial TX"
          active={serialTxActive}
          activeColor="var(--traffic-tx-active)"
          label={t("SerialMonitor_Filter_Tx")}
        />
      </div>
      <button
        type="button"
        title={serverButtonTooltip}
        aria-label={serverButtonTooltip}
        onClick={() => navigate("/settings/backend", { state: { autoRun: true } })}
        className="flex flex-col items-center gap-1.5"
      >
        <span>Server</span>
        <Dot
          testId="traffic-dot-server-status"
          title="Server online"
          titleOverride={serverButtonTooltip}
          active={serverOnline}
          activeColor="var(--traffic-online)"
          label={serverStatusLabel}
        />
        <Dot
          testId="traffic-dot-server-uplink"
          title="Server uplink"
          active={serverUplinkActive}
          activeColor="var(--traffic-tx-active)"
          label={t("SerialMonitor_Filter_Tx")}
        />
        <Dot
          testId="traffic-dot-server-downlink"
          title="Server downlink"
          active={serverDownlinkActive}
          activeColor="var(--traffic-rx-active)"
          label={t("SerialMonitor_Filter_Rx")}
        />
      </button>
    </div>
  );
}

function Dot({
  testId,
  title,
  active,
  activeColor,
  label,
  titleOverride,
}: {
  testId: string;
  title: string;
  active: boolean;
  activeColor: string;
  label: string;
  /** Used verbatim instead of the generic `${title}: active/idle` composition — for a dot whose
   * tooltip must match its enclosing button's (already-localized) tooltip exactly. */
  titleOverride?: string;
}) {
  return (
    <span className="flex items-center gap-1.5 text-xs">
      <span
        data-testid={testId}
        title={titleOverride ?? `${title}: ${active ? "active" : "idle"}`}
        className={cn("h-2 w-2 rounded-full transition-colors duration-300")}
        style={{ backgroundColor: active ? activeColor : "var(--traffic-idle)", opacity: active ? 1 : 0.45 }}
      />
      <span>{label}</span>
    </span>
  );
}
