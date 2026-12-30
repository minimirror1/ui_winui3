import { useTranslation } from "react-i18next";
import { cn } from "@/lib/cn";
import { useTrafficStore } from "@/stores/trafficStore";
import { ActivityDot } from "./ActivityDot";
import { SerialProgressIndicator } from "./SerialProgressIndicator";

const rowClass =
  "flex w-full items-center justify-between gap-2 rounded-md px-3 py-1.5 text-xs transition-colors hover:bg-muted";

/**
 * Serial and server TX/RX dots pinned to the bottom of the sidebar, under the progress of any long
 * serial transfer (the block grows upwards, so the dots never move). Same colours and store flags
 * as `routes/diagnostics/ConnectionStatusTab.tsx`; `trafficStore` is fed by `useTrafficEvents`,
 * which `ServerChip` mounts once in the always-present title bar. `onNavigate` is `AppShell`'s
 * guarded navigation, so a click asks first when leaving would drop unsaved operating-hours edits.
 */
export function SidebarTrafficIndicators({ onNavigate }: { onNavigate: (to: string) => void }) {
  const { t } = useTranslation();
  const serialRxActive = useTrafficStore((state) => state.serialRxActive);
  const serialTxActive = useTrafficStore((state) => state.serialTxActive);
  const serverOnline = useTrafficStore((state) => state.serverOnline);
  const serverUplinkActive = useTrafficStore((state) => state.serverUplinkActive);
  const serverDownlinkActive = useTrafficStore((state) => state.serverDownlinkActive);

  const serialTooltip = t("SidebarTraffic_Serial_Tooltip");
  const serverTooltip = t("SidebarTraffic_Server_Tooltip", {
    status: serverOnline ? t("ServerMonitor_Status_Online") : t("ServerMonitor_Status_Offline"),
  });

  return (
    <div className="mt-auto space-y-0.5 border-t border-border px-2 pt-2">
      <SerialProgressIndicator onNavigate={onNavigate} />
      <button
        type="button"
        title={serialTooltip}
        aria-label={serialTooltip}
        onClick={() => onNavigate("/diagnostics/serial")}
        className={rowClass}
      >
        <span>{t("Diagnostics_Serial_Header")}</span>
        <span className="flex items-center gap-2">
          <ActivityDot
            testId="sidebar-serial-tx"
            title={t("Traffic_SerialTx")}
            active={serialTxActive}
            activeColor="var(--traffic-tx-active)"
            label={t("SerialMonitor_Filter_Tx")}
          />
          <ActivityDot
            testId="sidebar-serial-rx"
            title={t("Traffic_SerialRx")}
            active={serialRxActive}
            activeColor="var(--traffic-rx-active)"
            label={t("SerialMonitor_Filter_Rx")}
          />
        </span>
      </button>
      <button
        type="button"
        title={serverTooltip}
        aria-label={serverTooltip}
        onClick={() => onNavigate("/diagnostics/status")}
        className={rowClass}
      >
        <span
          data-testid="sidebar-server-label"
          className={cn(!serverOnline && "text-muted-foreground")}
        >
          {t("Diagnostics_Server_Header")}
        </span>
        <span className="flex items-center gap-2">
          <ActivityDot
            testId="sidebar-server-uplink"
            title={t("Traffic_ServerUplink")}
            active={serverUplinkActive}
            activeColor="var(--traffic-tx-active)"
            label={t("SerialMonitor_Filter_Tx")}
          />
          <ActivityDot
            testId="sidebar-server-downlink"
            title={t("Traffic_ServerDownlink")}
            active={serverDownlinkActive}
            activeColor="var(--traffic-rx-active)"
            label={t("SerialMonitor_Filter_Rx")}
          />
        </span>
      </button>
    </div>
  );
}
