import { useTranslation } from "react-i18next";
import { AdvancedSection } from "./AdvancedSection";
import { AppSection } from "./AppSection";
import { CommunicationSection } from "./CommunicationSection";
import { ConnectionSection } from "./ConnectionSection";

/**
 * Settings screen (`SettingsPage.xaml`) — composes the Connection (Phase 9a), Communication/
 * time-sync (Phase 9g), and App (Phase 9g) sections. `migration-plan.md` §4.2 item 8's last
 * row, the XBee-only connection surface, stays `BLOCKED` (no XAML binding — see
 * `docs/migration-status.md`).
 */
export default function SettingsRoute() {
  const { t } = useTranslation();

  return (
    <div className="max-w-2xl space-y-6">
      <h1 className="text-lg font-semibold">{t("Settings_Title.Text")}</h1>

      <ConnectionSection />
      <CommunicationSection />
      <AppSection />
      <AdvancedSection />
    </div>
  );
}
