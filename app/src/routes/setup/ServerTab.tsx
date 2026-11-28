import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/disclosure";
import { useBackendSettingsStore } from "@/stores/backendSettingsStore";
import { ConnectionSection } from "@/routes/backend-settings/ConnectionSection";
import { LocalPanel } from "@/routes/backend-settings/LocalPanel";
import { MappingList } from "@/routes/backend-settings/MappingList";
import { RegistrationStatusCard } from "@/routes/backend-settings/RegistrationStatusCard";
import { ServerPanel } from "@/routes/backend-settings/ServerPanel";
import { ServerWizard } from "@/routes/backend-settings/ServerWizard";
import { WIZARD_PATH } from "@/routes/backend-settings/ServerWizard/format";
import type { Mode } from "@/routes/backend-settings/ServerWizard/machine";

/** `/setup/server/connect?step=` → wizard mode (§E.1): none = full, `edit`, `key`, `devices`. */
function modeFromStep(step: string | null): Mode {
  switch (step) {
    case "edit":
      return "edit";
    case "key":
      return "keyOnly";
    case "devices":
      return "devicesOnly";
    default:
      return "full";
  }
}

/**
 * `/setup/server` — the registration status card leads (§D); the mapping list sits beside it, and
 * the former page body (server cascade, connection info, local settings + its 저장) is folded
 * under "고급 설정". `/setup/server/connect` shows the setup wizard in place of all of it.
 */
export function ServerTab() {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const hydrate = useBackendSettingsStore((state) => state.hydrate);
  const save = useBackendSettingsStore((state) => state.save);
  const saving = useBackendSettingsStore((state) => state.saving);
  const localStatusMessage = useBackendSettingsStore((state) => state.localStatusMessage);
  const localStatusDetail = useBackendSettingsStore((state) => state.localStatusDetail);
  const inWizard = pathname === WIZARD_PATH;
  const step = params.get("step");

  useEffect(() => {
    if (!inWizard) {
      void hydrate();
    }
  }, [hydrate, inWizard]);

  if (inWizard) {
    // Keyed so a deep link to another mode starts that mode fresh.
    return <ServerWizard key={step ?? "full"} mode={modeFromStep(step)} onExit={() => navigate("/setup/server")} />;
  }

  return (
    <div className="max-w-5xl space-y-6">
      <p className="text-xs text-[hsl(var(--muted-foreground))]">{t("BackendSettings_Subtitle.Text")}</p>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <RegistrationStatusCard />
        <MappingList />
      </div>

      <Disclosure summary={t("RegStatus_Advanced")} className="rounded-lg border border-[hsl(var(--border))] p-4">
        <div className="mt-4 space-y-4">
          <div className="flex items-center justify-end gap-3">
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
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-[420px_1fr]">
            <div className="space-y-4">
              <ServerPanel />
              <ConnectionSection />
              <Link to="/diagnostics/status" className="text-xs underline">
                {t("Setup_Server_ConnectionTestHint")}
              </Link>
            </div>
            <LocalPanel />
          </div>
        </div>
      </Disclosure>
    </div>
  );
}
