import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { useTrafficStore } from "@/stores/trafficStore";
import { ActivityDot } from "./ActivityDot";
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
        <ActivityDot
          testId="traffic-dot-serial-rx"
          title="Serial RX"
          active={serialRxActive}
          activeColor="var(--traffic-rx-active)"
          label={t("SerialMonitor_Filter_Rx")}
        />
        <ActivityDot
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
        onClick={() => navigate("/diagnostics/status", { state: { autoRun: true } })}
        className="flex flex-col items-center gap-1.5"
      >
        <span>Server</span>
        <ActivityDot
          testId="traffic-dot-server-status"
          title="Server online"
          titleOverride={serverButtonTooltip}
          active={serverOnline}
          activeColor="var(--traffic-online)"
          label={serverStatusLabel}
        />
        <ActivityDot
          testId="traffic-dot-server-uplink"
          title="Server uplink"
          active={serverUplinkActive}
          activeColor="var(--traffic-tx-active)"
          label={t("SerialMonitor_Filter_Tx")}
        />
        <ActivityDot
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
