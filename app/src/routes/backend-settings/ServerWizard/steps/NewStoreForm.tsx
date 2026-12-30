import { useTranslation } from "react-i18next";
import { TimeZoneCombobox } from "@/components/TimeZoneCombobox";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/disclosure";
import { Input } from "@/components/ui/input";
import type { FormErrors, NewStoreFormApi } from "../useNewStoreForm";
import { WizardField } from "../WizardFrame";

const FIELD_LABELS: Record<keyof FormErrors, string> = {
  name: "RegWizard_Store_NewName",
  address: "RegWizard_Store_NewAddress",
  lat: "RegWizard_Store_Lat",
  lng: "RegWizard_Store_Lng",
};

/** The list of invalid fields shown above the screen after a failed 계속; nothing before one. */
export function NewStoreErrorSummary({ form }: { form: NewStoreFormApi }) {
  const { t } = useTranslation();
  if (form.invalidKeys.length === 0) {
    return null;
  }
  return (
    <div
      ref={form.refs.summaryRef}
      role="alert"
      tabIndex={-1}
      aria-labelledby="wizard-store-error-summary-title"
      className="space-y-1.5 rounded-md border border-[var(--conn-critical)] p-3 focus-visible:ring-2 focus-visible:ring-primary"
    >
      <p id="wizard-store-error-summary-title" className="text-sm font-semibold text-[var(--conn-critical)]">
        {t("RegWizard_Store_ErrorSummary", { count: form.invalidKeys.length })}
      </p>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
        {form.invalidKeys.map((key) => (
          <li key={key}>
            <Button variant="link" size="inline" onClick={() => form.focusField(key)}>
              {t(FIELD_LABELS[key])}
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The new-store fields, with the duplicate-name second confirmation under the name. */
export function NewStoreFields({
  form,
  country,
  onShowInList,
}: {
  form: NewStoreFormApi;
  country: string;
  onShowInList: () => void;
}) {
  const { t } = useTranslation();
  const { form: draft, errors, refs, change, blurCheck } = form;
  return (
    <div className="space-y-4">
      <WizardField
        id="wizard-store-name"
        label={t("RegWizard_Store_NewName")}
        required
        // The same-name question below is about this field.
        errorAnchor
        help={t("RegWizard_Store_NewNameHelp")}
        error={errors.name}
        warning={
          form.duplicateName ? (
            <>
              {t("RegWizard_Store_NewNameDuplicate")}{" "}
              <Button variant="link" size="inline" onClick={onShowInList}>
                {t("RegWizard_Store_ShowInList")}
              </Button>
            </>
          ) : null
        }
      >
        {(field) => (
          <Input
            {...field}
            ref={refs.nameRef}
            className="w-full"
            placeholder={t("RegWizard_Store_NewNamePlaceholder")}
            value={draft.name}
            onChange={(event) => change("name", event.target.value)}
            onBlur={() => blurCheck("name")}
          />
        )}
      </WizardField>
      {form.duplicateAsk && (
        <div
          role="alertdialog"
          aria-labelledby="wizard-store-dup-title"
          aria-describedby="wizard-store-dup-desc"
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              // Cancels only this block; the wizard's Esc (나중에 하기) must not also fire.
              event.preventDefault();
              event.stopPropagation();
              form.cancelDuplicate();
            }
          }}
          className="space-y-3 rounded-md border border-[var(--conn-caution-fg)] bg-[hsl(var(--muted)/0.4)] p-4"
        >
          <p id="wizard-store-dup-title" className="text-sm font-semibold">
            {t("RegWizard_Store_DupConfirmTitle")}
          </p>
          <p id="wizard-store-dup-desc" className="text-sm">
            {t("RegWizard_Store_DupConfirmBody", { name: draft.name.trim() })}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button ref={refs.keepNameRef} onClick={form.cancelDuplicate}>
              {t("RegWizard_Store_DupConfirmRename")}
            </Button>
            <Button variant="outline" onClick={form.confirmDuplicate}>
              {t("RegWizard_Store_DupConfirmCreate")}
            </Button>
          </div>
        </div>
      )}
      <WizardField id="wizard-store-address" label={t("RegWizard_Store_NewAddress")} required error={errors.address}>
        {(field) => (
          <Input
            {...field}
            ref={refs.addressRef}
            className="w-full"
            placeholder={t("RegWizard_Store_NewAddressPlaceholder")}
            value={draft.address}
            onChange={(event) => change("address", event.target.value)}
            onBlur={() => blurCheck("address")}
          />
        )}
      </WizardField>
      <Disclosure summary={t("RegWizard_Store_More")} open={form.moreOpen} onOpenChange={form.setMoreOpen}>
        <div className="mt-3 space-y-3">
          <WizardField
            id="wizard-store-timezone"
            label={t("RegWizard_Store_Timezone")}
            help={t(form.pcZoneListed ? "RegWizard_Store_TimezoneHelp" : "RegWizard_Store_TimezoneHelpFallback")}
          >
            {(field) => (
              <TimeZoneCombobox
                id={field.id}
                aria-describedby={field["aria-describedby"]}
                className="w-full"
                currentCountry={country}
                value={draft.timezone}
                onChange={(timezone) => form.setForm({ ...draft, timezone })}
              />
            )}
          </WizardField>
          <div className="grid grid-cols-2 gap-3">
            <WizardField id="wizard-store-lat" label={t("RegWizard_Store_Lat")} error={errors.lat}>
              {(field) => (
                <Input
                  {...field}
                  ref={refs.latRef}
                  className="w-full"
                  inputMode="decimal"
                  placeholder={t("RegWizard_Store_LatPlaceholder")}
                  value={draft.lat}
                  onChange={(event) => change("lat", event.target.value)}
                />
              )}
            </WizardField>
            <WizardField id="wizard-store-lng" label={t("RegWizard_Store_Lng")} error={errors.lng}>
              {(field) => (
                <Input
                  {...field}
                  ref={refs.lngRef}
                  className="w-full"
                  inputMode="decimal"
                  placeholder={t("RegWizard_Store_LngPlaceholder")}
                  value={draft.lng}
                  onChange={(event) => change("lng", event.target.value)}
                />
              )}
            </WizardField>
          </div>
          <p className="text-xs text-muted-foreground">{t("RegWizard_Store_CoordHelp")}</p>
        </div>
      </Disclosure>
      <p className="text-xs text-muted-foreground">{t("RegWizard_Store_HoursNote")}</p>
    </div>
  );
}
