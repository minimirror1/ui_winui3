import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { ConnectionTestSection } from "@/routes/backend-settings/ConnectionTestSection";
import { StatusPanel } from "@/routes/server-monitor/StatusPanel";
import { useServerTrafficEvents } from "@/routes/server-monitor/useServerTrafficEvents";
import { TimeSyncCard } from "@/routes/settings/TimeSyncCard";
import { ActivityDot } from "@/shell/ActivityDot";
import { openConnectionPanel } from "@/shell/connectionPanelEvents";
import { useConnectionStore } from "@/stores/connectionStore";
import { useServerMonitorStore } from "@/stores/serverMonitorStore";
import { useTimeSyncStore } from "@/stores/timeSyncStore";
import { useTrafficStore } from "@/stores/trafficStore";

/**
 * `/diagnostics/status` — serial connection, server traffic, and time sync merged onto one page
 * (§A3). This is the only place `ConnectionTestSection` mounts. `useServerTrafficEvents` is called
 * here too (as it still is by `ServerMonitorPage`) so `serverMonitorStore.status` hydrates when
 * this tab is opened on its own — the two tabs are never mounted at the same time.
 */
export function ConnectionStatusTab() {
  const { t } = useTranslation();
  useServerTrafficEvents();

  const serialStatus = useConnectionStore((state) => state.status);
  const serialRxActive = useTrafficStore((state) => state.serialRxActive);
  const serialTxActive = useTrafficStore((state) => state.serialTxActive);

  const serverStatus = useServerMonitorStore((state) => state.status);
  const serverOnline = useTrafficStore((state) => state.serverOnline);
  const serverUplinkActive = useTrafficStore((state) => state.serverUplinkActive);
  const serverDownlinkActive = useTrafficStore((state) => state.serverDownlinkActive);

  const timeZoneId = useTimeSyncStore((state) => state.timeZoneId);

  const serialStatusText = serialStatus.connected
    ? `${t("Status_Connected")} — ${serialStatus.port} · ${serialStatus.baudRate}`
    : t("Status_Disconnected");

  return (
    <div className="max-w-3xl space-y-6">
      <section className="space-y-3 rounded-lg border border-[hsl(var(--border))] p-4">
        <h2 className="text-sm font-semibold">{t("Diagnostics_Serial_Header")}</h2>
        <p className="text-sm">{serialStatusText}</p>
        <div className="flex items-center gap-4">
          <ActivityDot
            testId="connection-status-serial-rx"
            title={t("Traffic_SerialRx")}
            active={serialRxActive}
            activeColor="var(--traffic-rx-active)"
            label={t("SerialMonitor_Filter_Rx")}
          />
          <ActivityDot
            testId="connection-status-serial-tx"
            title={t("Traffic_SerialTx")}
            active={serialTxActive}
            activeColor="var(--traffic-tx-active)"
            label={t("SerialMonitor_Filter_Tx")}
          />
        </div>
        <Button type="button" variant="outline" onClick={() => openConnectionPanel()}>
          {t("Diagnostics_OpenConnectionPanel")}
        </Button>
      </section>

      <section className="space-y-3 rounded-lg border border-[hsl(var(--border))] p-4">
        <h2 className="text-sm font-semibold">{t("Diagnostics_Server_Header")}</h2>
        <StatusPanel status={serverStatus} />
        <p className="text-sm">
          {serverOnline ? t("ServerMonitor_Status_Online") : t("ServerMonitor_Status_Offline")}
        </p>
        <div className="flex items-center gap-4">
          <ActivityDot
            testId="connection-status-server-uplink"
            title={t("Traffic_ServerUplink")}
            active={serverUplinkActive}
            activeColor="var(--traffic-tx-active)"
            label={t("SerialMonitor_Filter_Tx")}
          />
          <ActivityDot
            testId="connection-status-server-downlink"
            title={t("Traffic_ServerDownlink")}
            active={serverDownlinkActive}
            activeColor="var(--traffic-rx-active)"
            label={t("SerialMonitor_Filter_Rx")}
          />
        </div>
        <ConnectionTestSection />
      </section>

      <TimeSyncCard timeZoneId={timeZoneId} />
    </div>
  );
}
