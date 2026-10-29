import { useTranslation } from "react-i18next";
import { CountryCodeInput } from "@/components/CountryCodeInput";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import type { BackendStoreSummaryDto } from "@/ipc/BackendStoreSummaryDto";
import { Field } from "../Field";
import type { RegistrationFormState } from "./types";

export interface StoreStepProps {
  state: RegistrationFormState;
  patch: (partial: Partial<RegistrationFormState>) => void;
  availableStores: BackendStoreSummaryDto[];
  onToggleEdit: () => void;
}

/** Step 1 — `BackendRegistrationDialog.xaml`'s Store page. */
export function StoreStep({ state, patch, availableStores, onToggleEdit }: StoreStepProps) {
  const { t } = useTranslation();

  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        <Button
          type="button"
          variant={state.mode === "select" ? "default" : "outline"}
          onClick={() => patch({ mode: "select" })}
        >
          {t("BackendRegistration_ModeSelect")}
        </Button>
        <Button
          type="button"
          variant={state.mode === "new" ? "default" : "outline"}
          onClick={() => patch({ mode: "new" })}
        >
          {t("BackendRegistration_ModeNew")}
        </Button>
      </div>

      {state.mode === "select" ? (
        <div className="space-y-3">
          <Field label={t("BackendSettings_Store_Header.Header")}>
            <Select
              aria-label={t("BackendSettings_Store_Header.Header")}
              value={state.selectedStoreId}
              onChange={(event) => patch({ selectedStoreId: event.target.value })}
            >
              <option value="">—</option>
              {availableStores.map((store) => (
                <option key={store.storeId} value={store.storeId}>
                  {store.storeName ?? store.storeId}
                </option>
              ))}
            </Select>
          </Field>

          <Button
            type="button"
            variant="outline"
            disabled={!state.selectedStoreId}
            onClick={onToggleEdit}
          >
            {t("BackendRegistration_EditToggle")}
          </Button>

          {state.editExpanded && (
            <div className="space-y-2 rounded-md border border-[hsl(var(--border))] p-3">
              <Field label={t("BackendRegistration_StoreName_Header")}>
                <Input
                  aria-label={t("BackendRegistration_StoreName_Header")}
                  value={state.editStoreName}
                  onChange={(event) => patch({ editStoreName: event.target.value })}
                />
              </Field>
              <Field label={t("BackendSettings_CountryCode_Header.Header")}>
                <CountryCodeInput
                  aria-label={t("BackendSettings_CountryCode_Header.Header")}
                  value={state.editStoreCountryCode}
                  onChange={(value) => patch({ editStoreCountryCode: value })}
                />
              </Field>
              <Field label={t("BackendRegistration_Address_Header")}>
                <Input
                  aria-label={t("BackendRegistration_Address_Header")}
                  value={state.editStoreAddress}
                  onChange={(event) => patch({ editStoreAddress: event.target.value })}
                />
              </Field>
              <Field label={t("BackendRegistration_Latitude_Header")}>
                <Input
                  aria-label={t("BackendRegistration_Latitude_Header")}
                  value={state.editStoreLatitude}
                  onChange={(event) => patch({ editStoreLatitude: event.target.value })}
                />
              </Field>
              <Field label={t("BackendRegistration_Longitude_Header")}>
                <Input
                  aria-label={t("BackendRegistration_Longitude_Header")}
                  value={state.editStoreLongitude}
                  onChange={(event) => patch({ editStoreLongitude: event.target.value })}
                />
              </Field>
              <Field label={t("BackendRegistration_Timezone_Header")}>
                <Input
                  aria-label={t("BackendRegistration_Timezone_Header")}
                  value={state.editStoreTimezone}
                  onChange={(event) => patch({ editStoreTimezone: event.target.value })}
                />
              </Field>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-2">
          <Field label={t("BackendRegistration_StoreName_Header")}>
            <Input
              aria-label={t("BackendRegistration_StoreName_Header")}
              value={state.newStoreName}
              onChange={(event) => patch({ newStoreName: event.target.value })}
            />
          </Field>
          <Field label={t("BackendSettings_CountryCode_Header.Header")}>
            <CountryCodeInput
              aria-label={t("BackendSettings_CountryCode_Header.Header")}
              value={state.newStoreCountryCode}
              onChange={(value) => patch({ newStoreCountryCode: value })}
            />
          </Field>
          <Field label={t("BackendRegistration_Address_Header")}>
            <Input
              aria-label={t("BackendRegistration_Address_Header")}
              value={state.newStoreAddress}
              onChange={(event) => patch({ newStoreAddress: event.target.value })}
            />
          </Field>
          <Field label={t("BackendRegistration_Latitude_Header")}>
            <Input
              aria-label={t("BackendRegistration_Latitude_Header")}
              value={state.newStoreLatitude}
              onChange={(event) => patch({ newStoreLatitude: event.target.value })}
            />
          </Field>
          <Field label={t("BackendRegistration_Longitude_Header")}>
            <Input
              aria-label={t("BackendRegistration_Longitude_Header")}
              value={state.newStoreLongitude}
              onChange={(event) => patch({ newStoreLongitude: event.target.value })}
            />
          </Field>
          <Field label={t("BackendRegistration_Timezone_Header")}>
            <Input
              aria-label={t("BackendRegistration_Timezone_Header")}
              value={state.newStoreTimezone}
              onChange={(event) => patch({ newStoreTimezone: event.target.value })}
            />
          </Field>

          <p className="text-xs font-medium">{t("BackendRegistration_OperateTimes_Header")}</p>
          <div className="space-y-1">
            {state.operateTimes.map((entry, index) => (
              <div key={entry.dayOfWeek} className="flex items-center gap-2 text-xs">
                <span className="w-10">{entry.dayOfWeek}</span>
                <Input
                  aria-label={`${entry.dayOfWeek} ${t("BackendRegistration_OpenTime_Header")}`}
                  className="w-24"
                  value={entry.openTime}
                  onChange={(event) =>
                    patch({
                      operateTimes: state.operateTimes.map((candidate, i) =>
                        i === index ? { ...candidate, openTime: event.target.value } : candidate,
                      ),
                    })
                  }
                />
                <Input
                  aria-label={`${entry.dayOfWeek} ${t("BackendRegistration_CloseTime_Header")}`}
                  className="w-24"
                  value={entry.closeTime}
                  onChange={(event) =>
                    patch({
                      operateTimes: state.operateTimes.map((candidate, i) =>
                        i === index ? { ...candidate, closeTime: event.target.value } : candidate,
                      ),
                    })
                  }
                />
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
