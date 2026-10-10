import { Navigate, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { SectionTabs } from "@/components/SectionTabs";
import BackendSettingsRoute from "@/routes/backend-settings";
import OperatingHoursRoute from "@/routes/operating-hours";
import SettingsRoute from "@/routes/settings";

const SECTIONS = ["connection", "server", "hours"] as const;
type Section = (typeof SECTIONS)[number];

function isSection(value: string | undefined): value is Section {
  return SECTIONS.includes(value as Section);
}

/**
 * `/setup/:section` — the existing Settings/Backend Settings/Operating Hours pages mounted as-is
 * under a shared tab bar. They keep their own `<h1>`s for now (double titles are an accepted
 * interim); §A2 folds their fields together and drops the duplicates.
 */
export function SetupPage() {
  const { t } = useTranslation();
  const { section } = useParams<{ section: string }>();

  if (!isSection(section)) {
    return <Navigate to="/setup/connection" replace />;
  }

  return (
    <div className="space-y-4">
      <h1 className="text-lg font-semibold">{t("Nav_Setup")}</h1>
      <SectionTabs
        label={t("Setup_Tabs_Label")}
        items={[
          { to: "/setup/connection", label: t("Setup_Tab_Connection") },
          { to: "/setup/server", label: t("Setup_Tab_Server") },
          { to: "/setup/hours", label: t("Setup_Tab_Hours") },
        ]}
      />
      {section === "connection" && <SettingsRoute />}
      {section === "server" && <BackendSettingsRoute />}
      {section === "hours" && <OperatingHoursRoute />}
    </div>
  );
}
