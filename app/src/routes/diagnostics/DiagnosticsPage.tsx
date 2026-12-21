import { Navigate, useParams } from "react-router";
import { useTranslation } from "react-i18next";
import { SectionTabs } from "@/components/SectionTabs";
import { HelpButton } from "@/components/HelpButton";
import type { ScreenKey } from "@/manual";
import SerialMonitorRoute from "@/routes/serial-monitor";
import ServerMonitorRoute from "@/routes/server-monitor";
import { AdvancedSection } from "./AdvancedSection";
import { ConnectionStatusTab } from "./ConnectionStatusTab";
import { OperationHistoryTab } from "./OperationHistoryTab";

const SECTIONS = ["status", "serial", "server", "history"] as const;
type Section = (typeof SECTIONS)[number];

function isSection(value: string | undefined): value is Section {
  return SECTIONS.includes(value as Section);
}

// The manual has no topic for 조작 이력, so that tab has no help button.
const SECTION_SCREEN_KEY: Partial<Record<Section, ScreenKey>> = {
  status: "diagnostics/status",
  serial: "diagnostics/serial",
  server: "diagnostics/server",
};

/**
 * `/diagnostics/:section` — 연결 상태 · 시리얼 모니터 · 서버 트래픽 · 조작 이력 under a shared tab bar, plus
 * a page-level 고급 fold under whichever tab is open (§A3).
 */
export function DiagnosticsPage() {
  const { t } = useTranslation();
  const { section } = useParams<{ section: string }>();

  if (!isSection(section)) {
    return <Navigate to="/diagnostics/status" replace />;
  }

  const screenKey = SECTION_SCREEN_KEY[section];

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <h1 className="text-lg font-semibold">{t("Nav_Diagnostics")}</h1>
        {screenKey && <HelpButton screenKey={screenKey} />}
      </div>
      <SectionTabs
        label={t("Diagnostics_Tabs_Label")}
        items={[
          { to: "/diagnostics/status", label: t("Diagnostics_Tab_Status") },
          { to: "/diagnostics/serial", label: t("SerialMonitor_Title") },
          { to: "/diagnostics/server", label: t("Diagnostics_Tab_ServerTraffic") },
          { to: "/diagnostics/history", label: t("Diagnostics_Tab_History") },
        ]}
      />
      {section === "status" && <ConnectionStatusTab />}
      {section === "serial" && <SerialMonitorRoute />}
      {section === "server" && <ServerMonitorRoute />}
      {section === "history" && <OperationHistoryTab />}
      {/* Keyed by section so each tab's fold starts collapsed instead of sharing one instance's
          open state across tab switches. */}
      <AdvancedSection key={section} />
    </div>
  );
}
