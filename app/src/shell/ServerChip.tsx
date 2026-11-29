import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { useTrafficStore } from "@/stores/trafficStore";
import { ActivityDot } from "./ActivityDot";
import { useTrafficEvents } from "./useTrafficEvents";

/**
 * Title-bar server status chip (§A4). Mounts `useTrafficEvents()` — with `RailIndicators` gone,
 * `TitleBar` (always mounted) is the one place left to keep `trafficStore` fed from
 * `backend://traffic-changed`. Clicking opens 진단 › 연결 상태; an offline click also auto-runs the
 * connection test there, since that is the state where running it is actually useful.
 */
export function ServerChip() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  useTrafficEvents();
  const serverOnline = useTrafficStore((state) => state.serverOnline);

  const statusLabel = serverOnline
    ? t("ServerMonitor_Status_Online")
    : t("ServerMonitor_Status_Offline");
  const tooltip = t("RailIndicators_ServerButton_Tooltip", { status: statusLabel });

  return (
    <button
      type="button"
      title={tooltip}
      aria-label={tooltip}
      onClick={() => navigate("/diagnostics/status", { state: { autoRun: !serverOnline } })}
      className="flex items-center gap-1.5 rounded-full border border-[hsl(var(--border))] px-2.5 py-1 text-xs"
    >
      <ActivityDot
        testId="server-chip-dot"
        title={t("Traffic_ServerOnline")}
        titleOverride={tooltip}
        active={serverOnline}
        activeColor="var(--traffic-online)"
        label={statusLabel}
      />
    </button>
  );
}
