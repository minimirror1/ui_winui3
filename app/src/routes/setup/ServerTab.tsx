import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { useBackendSettingsStore } from "@/stores/backendSettingsStore";
import { ConnectionSection } from "@/routes/backend-settings/ConnectionSection";
import { LocalPanel } from "@/routes/backend-settings/LocalPanel";
import { MappingList } from "@/routes/backend-settings/MappingList";
import { ServerPanel } from "@/routes/backend-settings/ServerPanel";

/**
 * `/setup/server` — the former Backend Settings page's body (§A2), minus its own `<h1>`: the
 * Setup tab bar above already names the section. Server-selection cascade ([`ServerPanel`]),
 * connection/API-key ([`ConnectionSection`]), local settings + compare ([`LocalPanel`]), and the
 * read-only mapping list ([`MappingList`]). The one connection test moved to Diagnostics › 연결
 * 상태 in §A3; this tab links there instead of duplicating it.
 */
export function ServerTab() {
  const { t } = useTranslation();
  const hydrate = useBackendSettingsStore((state) => state.hydrate);
  const save = useBackendSettingsStore((state) => state.save);
  const saving = useBackendSettingsStore((state) => state.saving);
  const localStatusMessage = useBackendSettingsStore((state) => state.localStatusMessage);
  const localStatusDetail = useBackendSettingsStore((state) => state.localStatusDetail);

  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  return (
    <div className="max-w-5xl space-y-6">
      <div className="flex items-center justify-between gap-4">
        <p className="text-xs text-[hsl(var(--muted-foreground))]">
          {t("BackendSettings_Subtitle.Text")}
        </p>
        <div className="flex items-center gap-3">
          {localStatusMessage && (
            <span
              className="max-w-xs text-xs text-[hsl(var(--muted-foreground))]"
              title={localStatusDetail ?? undefined}
            >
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
          <Link to="/diagnostics/status" className="text-xs underline">
            {t("Setup_Server_ConnectionTestHint")}
          </Link>
        </div>
        <div className="space-y-4">
          <LocalPanel />
          <MappingList />
        </div>
      </div>
    </div>
  );
}
