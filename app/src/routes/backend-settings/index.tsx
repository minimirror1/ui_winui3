import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { useBackendSettingsStore } from "@/stores/backendSettingsStore";
import { ConnectionSection } from "./ConnectionSection";
import { ConnectionTestSection } from "./ConnectionTestSection";
import { LocalPanel } from "./LocalPanel";
import { MappingList } from "./MappingList";
import { ServerPanel } from "./ServerPanel";

/**
 * Backend Settings screen (`BackendSettingsPage.xaml`) — the main panels only (Phase 9h):
 * server-selection cascade ([`ServerPanel`]), connection/API-key ([`ConnectionSection`]),
 * local settings + compare ([`LocalPanel`]), and the read-only mapping list ([`MappingList`]).
 * The registration wizard, the mapping-edit dialog, the API-key startup prompt, and the server
 * monitor are separate screens — see `docs/migration-status.md` for their status.
 */
export default function BackendSettingsRoute() {
  const { t } = useTranslation();
  const hydrate = useBackendSettingsStore((state) => state.hydrate);
  const save = useBackendSettingsStore((state) => state.save);
  const saving = useBackendSettingsStore((state) => state.saving);
  const localStatusMessage = useBackendSettingsStore((state) => state.localStatusMessage);

  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  return (
    <div className="max-w-5xl space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h1 className="text-lg font-semibold">{t("BackendSettings_Title.Text")}</h1>
          <p className="text-xs text-[hsl(var(--muted-foreground))]">
            {t("BackendSettings_Subtitle.Text")}
          </p>
        </div>
        <div className="flex items-center gap-3">
          {localStatusMessage && (
            <span className="max-w-xs text-xs text-[hsl(var(--muted-foreground))]">
              {localStatusMessage}
            </span>
          )}
          <Button type="button" onClick={() => void save()} disabled={saving}>
            {t("BackendSettings_SaveButton")}
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[420px_1fr]">
        <div className="space-y-4">
          <ServerPanel />
          <ConnectionSection />
          <ConnectionTestSection />
        </div>
        <div className="space-y-4">
          <LocalPanel />
          <MappingList />
        </div>
      </div>
    </div>
  );
}
