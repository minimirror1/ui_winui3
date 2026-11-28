import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { useBackendSettingsStore } from "@/stores/backendSettingsStore";
import { Field } from "./Field";

/**
 * Port of the "서버 접속 정보" expander (`BackendSettingsPage.xaml:127-171`) — sync switch, base
 * URL and bearer token. The API key is no longer typed here: the box links to the setup wizard's
 * key screen, which checks a key before saving it and never keeps the plaintext anywhere.
 */
export function ConnectionSection() {
  const { t } = useTranslation();
  const isSyncEnabled = useBackendSettingsStore((state) => state.isSyncEnabled);
  const baseUrl = useBackendSettingsStore((state) => state.baseUrl);
  const bearerToken = useBackendSettingsStore((state) => state.bearerToken);
  const apiKeyPresent = useBackendSettingsStore((state) => state.apiKeyPresent);
  const setLocalField = useBackendSettingsStore((state) => state.setLocalField);

  const [editing, setEditing] = useState(false);

  return (
    <section className="space-y-4 rounded-lg border border-[hsl(var(--border))] p-4">
      <h2 className="text-sm font-semibold">{t("BackendSettings_Connection_Header.Text")}</h2>

      <Field label={t("BackendSettings_SyncEnabled_Header.Header")}>
        <Switch
          checked={isSyncEnabled}
          onCheckedChange={(enabled) => setLocalField("isSyncEnabled", enabled)}
          aria-label={t("BackendSettings_SyncEnabled_Header.Header")}
        />
      </Field>

      <Button
        type="button"
        variant="outline"
        onClick={() => setEditing((value) => !value)}
        className="w-full"
      >
        {editing
          ? t("BackendSettings_ConnectionLock_Button")
          : t("BackendSettings_ConnectionEdit_Button")}
      </Button>

      {!editing && (
        <p className="text-xs text-[hsl(var(--muted-foreground))]">
          {t("BackendSettings_ConnectionLocked_Message")}
        </p>
      )}

      {editing && (
        <div className="space-y-3 pt-1">
          <Field label={t("BackendSettings_BaseUrl_Header.Header")}>
            <Input
              aria-label={t("BackendSettings_BaseUrl_Header.Header")}
              value={baseUrl}
              onChange={(event) => setLocalField("baseUrl", event.target.value)}
            />
          </Field>

          <Field label={t("BackendSettings_BearerToken_Header.Header")}>
            <Input
              type="password"
              aria-label={t("BackendSettings_BearerToken_Header.Header")}
              value={bearerToken}
              onChange={(event) => setLocalField("bearerToken", event.target.value)}
            />
          </Field>

          <div className="space-y-2 rounded-md border border-[hsl(var(--border))] p-3">
            <p className="text-xs font-medium">{t("BackendSettings_ApiKey_Header.Header")}</p>
            <p className="text-xs text-[hsl(var(--muted-foreground))]">
              {apiKeyPresent
                ? t("BackendSettings_ApiKeyPresent")
                : t("BackendSettings_ApiKeyAbsent")}
            </p>
            <Link to="/setup/server/connect?step=key" className="text-xs underline">
              {t("RegStatus_OpenKeyStep")}
            </Link>
          </div>
        </div>
      )}
    </section>
  );
}
