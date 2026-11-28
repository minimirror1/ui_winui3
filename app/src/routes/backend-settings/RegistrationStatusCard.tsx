import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useBackendSettingsStore } from "@/stores/backendSettingsStore";
import { useServerMonitorStore } from "@/stores/serverMonitorStore";
import { DEFAULT_BASE_URL, hostOf } from "./ServerWizard/constants";
import { clearProgress, loadProgress } from "./ServerWizard/persistence";
import { countryName, formatSavedAt, relativeTime, WIZARD_PATH } from "./ServerWizard/format";

/**
 * `/setup/server`'s lead card (§D): "not connected yet → one button" or "connected → what, and
 * the two fixes". Every entry into the wizard starts here.
 */
export function RegistrationStatusCard() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const storeId = useBackendSettingsStore((s) => s.storeId);
  const pcId = useBackendSettingsStore((s) => s.pcId);
  const storeName = useBackendSettingsStore((s) => s.storeName);
  const storeCountryCode = useBackendSettingsStore((s) => s.storeCountryCode);
  const pcName = useBackendSettingsStore((s) => s.pcName);
  const baseUrl = useBackendSettingsStore((s) => s.baseUrl);
  const isSyncEnabled = useBackendSettingsStore((s) => s.isSyncEnabled);
  const mappings = useBackendSettingsStore((s) => s.deviceObjectMappings);
  const serverObjects = useBackendSettingsStore((s) => s.serverObjects);
  const apiKeyPresent = useBackendSettingsStore((s) => s.apiKeyPresent);
  const setLocalField = useBackendSettingsStore((s) => s.setLocalField);
  const save = useBackendSettingsStore((s) => s.save);
  const saving = useBackendSettingsStore((s) => s.saving);
  const lastSuccessAt = useServerMonitorStore((s) => s.status.lastSuccessAt);
  const lastFailureAt = useServerMonitorStore((s) => s.status.lastFailureAt);
  const [progress, setProgress] = useState(() => loadProgress());

  const resumeLine = progress && (
    <p className="text-sm">
      {t("RegStatus_Resume", {
        date: formatSavedAt(progress.savedAt, i18n.language),
        stepName: t(`RegWizard_StepName_${progress.step}`),
      })}
    </p>
  );
  const restart = () => {
    clearProgress();
    setProgress(null);
    navigate(WIZARD_PATH);
  };

  if (!storeId || !pcId) {
    return (
      <section aria-labelledby="reg-status-title" className="space-y-3 rounded-lg border border-[hsl(var(--border))] p-5">
        <h2 id="reg-status-title" className="text-base font-semibold">
          {t("RegStatus_Unregistered_Title")}
        </h2>
        <p className="text-sm text-[hsl(var(--muted-foreground))]">{t("RegStatus_Unregistered_Desc")}</p>
        {resumeLine}
        <div className="flex gap-2">
          {progress ? (
            <>
              <Button onClick={() => navigate(WIZARD_PATH)}>{t("RegStatus_Continue")}</Button>
              <Button variant="outline" onClick={restart}>
                {t("RegStatus_Restart")}
              </Button>
            </>
          ) : (
            <Button size="lg" onClick={() => navigate(WIZARD_PATH)}>
              {t("RegStatus_Start")}
            </Button>
          )}
        </div>
      </section>
    );
  }

  const known = new Set(serverObjects.map((object) => object.objectId));
  const missing = mappings.filter((mapping) => !known.has(mapping.objectId)).length;
  const now = Date.now();
  const failedLater = lastFailureAt !== null && (lastSuccessAt === null || lastFailureAt > lastSuccessAt);
  const isDefault = !baseUrl || baseUrl === DEFAULT_BASE_URL;

  const toggleSync = async (enabled: boolean) => {
    setLocalField("isSyncEnabled", enabled);
    if (!(await save())) {
      setLocalField("isSyncEnabled", !enabled);
    }
  };

  const item = (label: string, value: ReactNode) => (
    <div className="flex gap-3 py-1.5">
      <dt className="w-28 shrink-0 text-sm text-[hsl(var(--muted-foreground))]">{label}</dt>
      <dd className="flex-1 text-sm">{value}</dd>
    </div>
  );

  return (
    <section aria-labelledby="reg-status-title" className="space-y-3 rounded-lg border border-[hsl(var(--border))] p-5">
      <h2 id="reg-status-title" className="text-base font-semibold">
        {isSyncEnabled ? t("RegStatus_Registered_Title") : t("RegStatus_Registered_SyncOff")}
      </h2>
      <dl className="divide-y divide-[hsl(var(--border))]">
        {item(t("RegStatus_Server"), <>{hostOf(baseUrl || DEFAULT_BASE_URL)}{isDefault && ` ${t("RegStatus_Default")}`}</>)}
        {item(
          t("RegStatus_Store"),
          <>
            {storeName || storeId}
            {storeCountryCode && ` · ${countryName(storeCountryCode, i18n.language)}`}
          </>,
        )}
        {item(t("RegStatus_Pc"), pcName || pcId)}
        {item(
          t("RegStatus_Devices"),
          <>
            {t("RegStatus_DevicesValue", { count: mappings.length })}
            {missing > 0 && (
              <span className="ml-2 text-[var(--conn-caution-fg)]">{t("RegStatus_DevicesMissing", { count: missing })}</span>
            )}
          </>,
        )}
        {item(
          t("RegStatus_Sync"),
          <span className="flex items-center gap-2">
            <Switch
              checked={isSyncEnabled}
              disabled={saving}
              onCheckedChange={(enabled) => void toggleSync(enabled)}
              aria-label={t("RegStatus_Sync")}
            />
            {isSyncEnabled ? t("RegStatus_SyncOn") : t("RegStatus_SyncOff")}
          </span>,
        )}
        {item(
          t("RegStatus_LastSync"),
          <>
            {lastSuccessAt !== null ? relativeTime(lastSuccessAt, now, t) : t("RegStatus_LastSyncNone")}
            {failedLater && lastFailureAt !== null && (
              <span className="ml-2 text-[var(--conn-caution-fg)]">
                {t("RegStatus_LastFailure", { when: relativeTime(lastFailureAt, now, t) })} —{" "}
                <Link to="/diagnostics/status" className="underline">
                  {t("RegStatus_OpenDiagnostics")}
                </Link>
              </span>
            )}
          </>,
        )}
        {item(
          t("RegStatus_ApiKey"),
          apiKeyPresent ? (
            t("RegStatus_ApiKeySaved")
          ) : (
            <span className="text-[var(--conn-caution-fg)]">
              {t("RegStatus_ApiKeyMissing")} —{" "}
              <Link to={`${WIZARD_PATH}?step=key`} className="underline">
                {t("RegStatus_AddKey")}
              </Link>
            </span>
          ),
        )}
      </dl>
      {resumeLine}
      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={() => navigate(progress ? WIZARD_PATH : `${WIZARD_PATH}?step=edit`)}>
          {progress ? t("RegStatus_Continue") : t("RegStatus_Edit")}
        </Button>
        <Button variant="outline" onClick={() => navigate(`${WIZARD_PATH}?step=devices`)}>
          {t("RegStatus_FixDevices")}
        </Button>
        <Link to="/diagnostics/status" className="px-2 text-sm underline">
          {t("RegStatus_OpenDiagnostics")}
        </Link>
      </div>
    </section>
  );
}
