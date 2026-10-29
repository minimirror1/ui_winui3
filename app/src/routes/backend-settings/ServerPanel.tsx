import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { CountryCodeInput } from "@/components/CountryCodeInput";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { useBackendSettingsStore } from "@/stores/backendSettingsStore";
import { Field } from "./Field";
import { RegistrationWizard } from "./RegistrationWizard";

/**
 * Port of the "서버 선택" card + the Country -> Store -> PC cascade
 * (`BackendSettingsPage.xaml:88-125`, `BackendSettingsViewModel.cs:174-268`) and the read-only
 * "서버 오브제" list below it. The cascade's loading/empty/error states come from
 * `useBackendSettingsStore`'s explicit `cascadeStatus` state machine rather than an `isLoading`
 * flag, so a stale fetch can't resurrect a list the user has since navigated away from
 * (`docs/migration-status.md` row "백엔드 설정 — 서버 선택 캐스케이드").
 */
export function ServerPanel() {
  const { t } = useTranslation();
  const selectedCountryCode = useBackendSettingsStore((state) => state.selectedCountryCode);
  const cascadeStatus = useBackendSettingsStore((state) => state.cascadeStatus);
  const cascadeMessage = useBackendSettingsStore((state) => state.cascadeMessage);
  const storeList = useBackendSettingsStore((state) => state.storeList);
  const selectedStoreId = useBackendSettingsStore((state) => state.selectedStoreId);
  const pcList = useBackendSettingsStore((state) => state.pcList);
  const selectedPcId = useBackendSettingsStore((state) => state.selectedPcId);
  const serverObjects = useBackendSettingsStore((state) => state.serverObjects);
  const selectCountryCode = useBackendSettingsStore((state) => state.selectCountryCode);
  const selectStore = useBackendSettingsStore((state) => state.selectStore);
  const selectPc = useBackendSettingsStore((state) => state.selectPc);
  const applyServerValues = useBackendSettingsStore((state) => state.applyServerValues);
  const [wizardOpen, setWizardOpen] = useState(false);
  // What is typed in the country box. It follows the store when the selection changes under it
  // (the registration wizard finishing), but a half-typed or rejected entry stays put until a
  // code on the ISO 3166-1 list is committed — only that ever reaches `selectCountryCode`.
  const [countryText, setCountryText] = useState(selectedCountryCode);
  useEffect(() => {
    setCountryText(selectedCountryCode);
  }, [selectedCountryCode]);

  const isLoading = cascadeStatus === "loadingStores" || cascadeStatus === "loadingDetail";
  const canApply = cascadeStatus === "detailLoaded" && Boolean(selectedPcId);
  // `IsRegistrationAvailable` — the wizard needs a country code already selected (its Step 1
  // "select existing" list comes from this panel's `storeList`, not its own fetch).
  const isRegistrationAvailable = Boolean(selectedCountryCode);

  return (
    <section className="space-y-4 rounded-lg border border-[hsl(var(--border))] p-4">
      <h2 className="text-sm font-semibold">{t("BackendSettings_ServerSelection_Header.Text")}</h2>

      <Field label={t("BackendSettings_CountryCode_Header.Header")}>
        <CountryCodeInput
          aria-label={t("BackendSettings_CountryCode_Header.Header")}
          value={countryText}
          onChange={setCountryText}
          onCommit={(code) => {
            if (code !== selectedCountryCode) {
              void selectCountryCode(code);
            }
          }}
          allowEmpty
        />
      </Field>

      <Field label={t("BackendSettings_Store_Header.Header")}>
        <Select
          aria-label={t("BackendSettings_Store_Header.Header")}
          value={selectedStoreId}
          onChange={(event) => void selectStore(event.target.value)}
          disabled={storeList.length === 0}
        >
          <option value="">—</option>
          {storeList.map((store) => (
            <option key={store.storeId} value={store.storeId}>
              {store.storeName ?? store.storeId}
            </option>
          ))}
        </Select>
      </Field>

      <Field label={t("BackendSettings_Pc_Header.Header")}>
        <Select
          aria-label={t("BackendSettings_Pc_Header.Header")}
          value={selectedPcId}
          onChange={(event) => selectPc(event.target.value)}
          disabled={pcList.length === 0}
        >
          <option value="">—</option>
          {pcList.map((pc) => (
            <option key={pc.pcId} value={pc.pcId}>
              {pc.pcName ?? pc.pcId}
            </option>
          ))}
        </Select>
      </Field>

      <Button type="button" onClick={applyServerValues} disabled={!canApply} className="w-full">
        {t("BackendSettings_ApplyServerValues_Button")}
      </Button>

      <Button
        type="button"
        variant="outline"
        onClick={() => setWizardOpen(true)}
        disabled={!isRegistrationAvailable}
        className="w-full"
      >
        {t("BackendRegistration_OpenButton")}
      </Button>
      {!isRegistrationAvailable && (
        <p className="text-xs text-[hsl(var(--muted-foreground))]">
          {t("BackendRegistration_CountryCodeHint")}
        </p>
      )}
      <RegistrationWizard open={wizardOpen} onOpenChange={setWizardOpen} />

      {isLoading && (
        <p className="text-xs text-[hsl(var(--muted-foreground))]">{t("BackendSettings_Loading")}</p>
      )}
      {!isLoading && cascadeMessage && (
        <p className="text-sm text-[hsl(var(--muted-foreground))]">{cascadeMessage}</p>
      )}

      <div className="space-y-2">
        <h3 className="text-sm font-semibold">{t("BackendSettings_ServerObjects_Header.Text")}</h3>
        <div className="max-h-64 space-y-1 overflow-y-auto text-xs">
          {serverObjects.length === 0 && (
            <p className="text-[hsl(var(--muted-foreground))]">{t("BackendSettings_MappingEmpty")}</p>
          )}
          {serverObjects.map((object) => (
            <div key={object.objectId} className="flex items-center justify-between gap-2">
              <span>{object.objectName ?? object.objectId}</span>
              <span className="text-[hsl(var(--muted-foreground))]">{object.objectId}</span>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
