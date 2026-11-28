import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Switch } from "@/components/ui/switch";
import { useBackendSettingsStore } from "@/stores/backendSettingsStore";
import { effectivePcName, effectiveStoreName, pcNeedsRename } from "../commitPlan";
import { DEFAULT_BASE_URL, hostOf, type StepProps } from "../constants";
import { keptList } from "../format";
import type { StepId } from "../machine";
import { summarizeRows } from "../suggestMappings";
import { WizardFrame } from "../WizardFrame";

/** Screen 6a (§B.8): the summary, each line with a 바꾸기 link, the sync switch, and 등록하기. */
export function ReviewStep({ state, dispatch, onBack, onLater, onRegister }: StepProps & { onRegister: () => void }) {
  const { t } = useTranslation();
  const interval = useBackendSettingsStore((s) => s.syncIntervalSeconds);
  const apiKeyPresent = useBackendSettingsStore((s) => s.apiKeyPresent);
  const summary = summarizeRows(state.devices.rows);
  // Only non-zero clauses, so the line never says "0대".
  const devicesValue = [
    summary.matched > 0 && t("RegWizard_Review_DevicesMatched", { matched: summary.matched }),
    summary.create > 0 && t("RegWizard_Review_DevicesCreate", { create: summary.create }),
    summary.none > 0 && t("RegWizard_Review_DevicesSkipped", { skipped: summary.none }),
  ]
    .filter(Boolean)
    .join(" · ");
  const kept = keptList(state.created, t);
  const host = hostOf(state.server.baseUrl);
  const serverValue = state.server.baseUrl === DEFAULT_BASE_URL ? t("RegWizard_Review_ServerDefault", { host }) : host;
  const serverPassed = state.server.check.status === "ok" || state.server.check.status === "warn";
  const pcState =
    state.pc.choice?.kind === "new"
      ? t("RegWizard_Review_PcNew")
      : pcNeedsRename(state)
        ? t("RegWizard_Review_PcRename")
        : t("RegWizard_Review_PcExisting");

  const row = (label: string, value: ReactNode, step: StepId) => (
    <div className="flex items-start gap-3 border-b border-[hsl(var(--border))] py-2 last:border-0">
      <dt className="w-24 shrink-0 text-sm text-[hsl(var(--muted-foreground))]">{label}</dt>
      <dd className="flex-1 text-sm">{value}</dd>
      <dd>
        <button
          type="button"
          className="text-sm underline"
          aria-label={t("RegWizard_Review_ChangeLabel", { item: label })}
          onClick={() => dispatch({ type: "GOTO", step, returnToReview: true })}
        >
          {t("RegWizard_Review_Change")}
        </button>
      </dd>
    </div>
  );

  return (
    <WizardFrame
      mode={state.mode}
      step="review"
      title={t("RegWizard_Review_Title")}
      description={t("RegWizard_Review_Desc")}
      primary={{ label: t("RegWizard_Review_Primary"), onClick: onRegister }}
      onBack={onBack}
      onLater={onLater}
    >
      <dl className="rounded-md border border-[hsl(var(--border))] px-3">
        {row(t("RegWizard_Review_Server"), <>{serverValue}{serverPassed && <> · {t("RegWizard_Review_Connected")}</>}</>, "server")}
        {row(
          t("RegWizard_Review_Key"),
          state.key.check.status === "ok" ? t("RegWizard_Review_KeyChecked") : apiKeyPresent ? t("RegWizard_Review_KeySaved") : "—",
          "key",
        )}
        {row(
          t("RegWizard_Review_Store"),
          <>
            {effectiveStoreName(state)} —{" "}
            {state.store.choice?.kind === "new" ? t("RegWizard_Review_StoreNew") : t("RegWizard_Review_StoreExisting")}
          </>,
          "store",
        )}
        {row(t("RegWizard_Review_Pc"), <>{effectivePcName(state)} — {pcState}</>, "pc")}
        {row(
          t("RegWizard_Review_Devices"),
          devicesValue || t("RegWizard_Review_DevicesNone"),
          "devices",
        )}
      </dl>

      <div className="flex items-start gap-3">
        <Switch
          id="wizard-sync"
          checked={state.sync.enabled}
          onCheckedChange={(enabled) => dispatch({ type: "SYNC", enabled })}
          aria-label={t("RegWizard_Review_Sync")}
          aria-describedby="wizard-sync-help"
        />
        <div>
          <label htmlFor="wizard-sync" className="text-sm font-medium">
            {t("RegWizard_Review_Sync")}
          </label>
          <p id="wizard-sync-help" className="text-xs text-[hsl(var(--muted-foreground))]">
            {t("RegWizard_Review_SyncHelp", { interval })}
          </p>
        </div>
      </div>

      {kept && <p className="text-sm">{t("RegWizard_Commit_Kept", { list: kept })}</p>}
    </WizardFrame>
  );
}
