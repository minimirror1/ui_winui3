import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useBackendSettingsStore } from "@/stores/backendSettingsStore";
import { comparisonFieldText, comparisonSummary } from "./comparisonText";
import { Field } from "./Field";

/**
 * Port of "로컬 PC 설정" + "스토어 및 PC 식별자" + the comparison table
 * (`BackendSettingsPage.xaml:210-293`, `BackendSettingsViewModel.cs:94-141`). Field-level
 * mismatch messages (Store Country Code / PC ID / sw_version) come from the last `backend_compare`
 * result's codes (`comparisonText.ts`), same placement as the WinUI `TextBlock`s under each row.
 */
export function LocalPanel() {
  const { t } = useTranslation();
  const syncIntervalSeconds = useBackendSettingsStore((state) => state.syncIntervalSeconds);
  const pcName = useBackendSettingsStore((state) => state.pcName);
  const softwareVersion = useBackendSettingsStore((state) => state.softwareVersion);
  const storeId = useBackendSettingsStore((state) => state.storeId);
  const storeName = useBackendSettingsStore((state) => state.storeName);
  const storeCountryCode = useBackendSettingsStore((state) => state.storeCountryCode);
  const pcId = useBackendSettingsStore((state) => state.pcId);
  const setLocalField = useBackendSettingsStore((state) => state.setLocalField);
  const comparison = useBackendSettingsStore((state) => state.comparison);
  const compare = useBackendSettingsStore((state) => state.compare);

  const fieldMessage = (fieldName: string) => {
    const field = comparison?.fields.find((candidate) => candidate.fieldName === fieldName);
    return field ? comparisonFieldText(t, field) : "";
  };
  const summary = comparison ? comparisonSummary(comparison) : null;

  return (
    <section className="space-y-4 rounded-lg border border-border p-4">
      <div className="flex items-center justify-between gap-4">
        <h2 className="text-sm font-semibold">{t("BackendSettings_LocalSettings_Header.Text")}</h2>
        <Button type="button" variant="outline" onClick={() => void compare()}>
          {t("BackendSettings_CompareButton")}
        </Button>
      </div>

      <Field label={t("BackendSettings_SyncInterval_Header.Header")}>
        <Input
          type="number"
          min={1}
          aria-label={t("BackendSettings_SyncInterval_Header.Header")}
          value={syncIntervalSeconds}
          onChange={(event) =>
            setLocalField("syncIntervalSeconds", Math.max(1, Number(event.target.value) || 1))
          }
          className="w-24"
        />
      </Field>

      <Field label={t("BackendSettings_PcName_Header.Header")}>
        <Input
          aria-label={t("BackendSettings_PcName_Header.Header")}
          value={pcName}
          onChange={(event) => setLocalField("pcName", event.target.value)}
        />
      </Field>

      <Field label={t("BackendSettings_SoftwareVersion_Header.Header")}>
        <Input
          aria-label={t("BackendSettings_SoftwareVersion_Header.Header")}
          value={softwareVersion}
          onChange={(event) => setLocalField("softwareVersion", event.target.value)}
        />
      </Field>
      {fieldMessage("SwVersion") && (
        <p className="text-sm text-[var(--conn-critical)]">{fieldMessage("SwVersion")}</p>
      )}

      <h3 className="pt-2 text-sm font-semibold">{t("BackendSettings_Identifiers_Header.Text")}</h3>
      <p className="text-sm text-[var(--conn-caution-fg)]">{t("RegStatus_LocalIdWarning")}</p>

      <Field label={t("BackendSettings_StoreId_Header.Header")}>
        <Input
          aria-label={t("BackendSettings_StoreId_Header.Header")}
          value={storeId}
          onChange={(event) => setLocalField("storeId", event.target.value)}
        />
      </Field>

      <Field label={t("BackendSettings_StoreName_Header.Header")}>
        <Input
          aria-label={t("BackendSettings_StoreName_Header.Header")}
          value={storeName}
          onChange={(event) => setLocalField("storeName", event.target.value)}
        />
      </Field>

      <Field label={t("BackendSettings_StoreCountryCode_Header.Header")}>
        <Input
          aria-label={t("BackendSettings_StoreCountryCode_Header.Header")}
          value={storeCountryCode}
          onChange={(event) => setLocalField("storeCountryCode", event.target.value)}
        />
      </Field>
      {fieldMessage("StoreCountryCode") && (
        <p className="text-sm text-[var(--conn-critical)]">{fieldMessage("StoreCountryCode")}</p>
      )}

      <Field label={t("BackendSettings_PcId_Header.Header")}>
        <Input
          aria-label={t("BackendSettings_PcId_Header.Header")}
          value={pcId}
          onChange={(event) => setLocalField("pcId", event.target.value)}
        />
      </Field>
      {fieldMessage("PcId") && <p className="text-sm text-[var(--conn-critical)]">{fieldMessage("PcId")}</p>}

      {comparison && (
        <div className="space-y-2 rounded-md border border-border p-3">
          <h3 className="text-sm font-semibold">{t("BackendSettings_Comparison_Header.Text")}</h3>
          {summary && <p className="text-sm">{t(summary.key, summary.params)}</p>}
          {comparison.fields.length > 0 && (
            <ul className="space-y-1 text-xs">
              {comparison.fields.map((field) => (
                <li
                  key={field.fieldName}
                  className={
                    field.isMatch
                      ? "text-muted-foreground"
                      : "text-[var(--conn-critical)]"
                  }
                >
                  {field.fieldName}: {field.isMatch ? "OK" : comparisonFieldText(t, field)}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
