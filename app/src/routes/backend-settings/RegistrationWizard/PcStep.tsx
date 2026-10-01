import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Field } from "../Field";
import type { RegistrationFormState } from "./types";

export interface PcStepProps {
  state: RegistrationFormState;
  patch: (partial: Partial<RegistrationFormState>) => void;
}

/** Step 2 — `BackendRegistrationDialog.xaml`'s PC page. */
export function PcStep({ state, patch }: PcStepProps) {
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
          <Field label={t("BackendSettings_Pc_Header.Header")}>
            <Select
              aria-label={t("BackendSettings_Pc_Header.Header")}
              value={state.selectedPcId}
              onChange={(event) => patch({ selectedPcId: event.target.value })}
              disabled={state.availablePcs.length === 0}
            >
              <option value="">—</option>
              {state.availablePcs.map((pc) => (
                <option key={pc.pcId} value={pc.pcId}>
                  {pc.pcName ?? pc.pcId}
                </option>
              ))}
            </Select>
          </Field>

          <Button
            type="button"
            variant="outline"
            disabled={!state.selectedPcId}
            onClick={() => patch({ editExpanded: !state.editExpanded })}
          >
            {t("BackendRegistration_EditToggle")}
          </Button>

          {state.editExpanded && (
            <div className="space-y-2 rounded-md border border-[hsl(var(--border))] p-3">
              <Field label={t("BackendSettings_PcName_Header.Header")}>
                <Input
                  aria-label={t("BackendSettings_PcName_Header.Header")}
                  value={state.editPcName}
                  onChange={(event) => patch({ editPcName: event.target.value })}
                />
              </Field>
              <Field label={t("BackendSettings_SoftwareVersion_Header.Header")}>
                <Input
                  aria-label={t("BackendSettings_SoftwareVersion_Header.Header")}
                  value={state.editPcSwVersion}
                  onChange={(event) => patch({ editPcSwVersion: event.target.value })}
                />
              </Field>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-2">
          <Field label={t("BackendSettings_PcName_Header.Header")}>
            <Input
              aria-label={t("BackendSettings_PcName_Header.Header")}
              value={state.newPcName}
              onChange={(event) => patch({ newPcName: event.target.value })}
            />
          </Field>
          <Field label={t("BackendSettings_SoftwareVersion_Header.Header")}>
            <Input
              aria-label={t("BackendSettings_SoftwareVersion_Header.Header")}
              value={state.newPcSwVersion}
              onChange={(event) => patch({ newPcSwVersion: event.target.value })}
            />
          </Field>
        </div>
      )}
    </div>
  );
}
