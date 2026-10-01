import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { settingsOpenFile, settingsOpenFolder } from "@/ipc/settings";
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
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-lg font-semibold">{t("Settings_Title.Text")}</h1>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() =>
              void settingsOpenFolder().catch(() => {
                // `ipc/invoke.ts` already toasted this (Phase 18) — just keep the click handler
                // from becoming an unhandled rejection.
              })
            }
          >
            {t("OpenSettingsFolder_Button")}
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() =>
              void settingsOpenFile().catch(() => {
                // `ipc/invoke.ts` already toasted this (Phase 18) — just keep the click handler
                // from becoming an unhandled rejection.
              })
            }
          >
            {t("OpenSettingsFile_Button")}
          </Button>
        </div>
      </div>

      <ConnectionSection />
      <CommunicationSection />
      <AppSection />
    </div>
  );
}
