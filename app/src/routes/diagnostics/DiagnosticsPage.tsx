import { Navigate, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { SectionTabs } from "@/components/SectionTabs";
import SerialMonitorRoute from "@/routes/serial-monitor";
import ServerMonitorRoute from "@/routes/server-monitor";

const SECTIONS = ["serial", "server"] as const;
type Section = (typeof SECTIONS)[number];

function isSection(value: string | undefined): value is Section {
  return SECTIONS.includes(value as Section);
}

/**
 * `/diagnostics/:section` — the existing Serial Monitor/Server Monitor pages mounted as-is under
 * a shared tab bar. §A3 adds the `status` section and switches the default to it.
 */
export function DiagnosticsPage() {
  const { t } = useTranslation();
  const { section } = useParams<{ section: string }>();

  if (!isSection(section)) {
    return <Navigate to="/diagnostics/serial" replace />;
  }

  return (
    <div className="space-y-4">
      <h1 className="text-lg font-semibold">{t("Nav_Diagnostics")}</h1>
      <SectionTabs
        label={t("Diagnostics_Tabs_Label")}
        items={[
          { to: "/diagnostics/serial", label: t("SerialMonitor_Title") },
          { to: "/diagnostics/server", label: t("Diagnostics_Tab_ServerTraffic") },
        ]}
      />
      {section === "serial" && <SerialMonitorRoute />}
      {section === "server" && <ServerMonitorRoute />}
    </div>
  );
}
