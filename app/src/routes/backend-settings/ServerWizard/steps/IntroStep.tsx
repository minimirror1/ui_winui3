import { useTranslation } from "react-i18next";
import { CheckCircle2 } from "lucide-react";
import type { StepProps } from "../constants";
import { formatSavedAt } from "../format";
import type { SavedProgress } from "../persistence";
import { WizardFrame } from "../WizardFrame";

/** Screen 0 (§B.2): what to have ready — or, with saved progress, "이어서 할까요?". */
export function IntroStep({
  state,
  onLater,
  saved,
  onStart,
  onResume,
  onRestart,
}: StepProps & {
  saved: SavedProgress | null;
  onStart: () => void;
  onResume: () => void;
  onRestart: () => void;
}) {
  const { t, i18n } = useTranslation();

  if (saved) {
    const partial = Boolean(saved.created.storeId || saved.created.pcId || Object.keys(saved.created.objectIds).length);
    return (
      <WizardFrame
        mode={state.mode}
        step="intro"
        title={t("RegWizard_Resume_Title")}
        description={t("RegWizard_Resume_Desc", {
          date: formatSavedAt(saved.savedAt, i18n.language),
          stepName: t(`RegWizard_StepName_${saved.step}`),
        })}
        primary={{ label: t("RegWizard_Resume_Continue"), onClick: onResume }}
        secondary={{ label: t("RegWizard_Resume_Restart"), onClick: onRestart }}
        onLater={onLater}
      >
        {partial && <p className="text-sm">{t("RegWizard_Resume_Partial")}</p>}
      </WizardFrame>
    );
  }

  return (
    <WizardFrame
      mode={state.mode}
      step="intro"
      title={t("RegWizard_Intro_Title")}
      description={t("RegWizard_Intro_Desc")}
      primary={{ label: t("RegWizard_Intro_Start"), onClick: onStart }}
      onLater={onLater}
    >
      <section className="space-y-2">
        <h3 className="text-sm font-semibold">{t("RegWizard_Intro_NeedsTitle")}</h3>
        <ul className="space-y-1.5 text-sm">
          {["RegWizard_Intro_NeedKey", "RegWizard_Intro_NeedStore", "RegWizard_Intro_NeedDevices"].map((key) => (
            <li key={key} className="flex gap-2">
              <CheckCircle2 size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-[var(--conn-success-fg)]" />
              <span>{t(key)}</span>
            </li>
          ))}
        </ul>
      </section>
      <section className="space-y-1">
        <h3 className="text-sm font-semibold">{t("RegWizard_Intro_FlowTitle")}</h3>
        <p className="text-sm">{t("RegWizard_Intro_Flow")}</p>
      </section>
      <p className="text-xs text-[hsl(var(--muted-foreground))]">{t("RegWizard_Intro_Time")}</p>
    </WizardFrame>
  );
}
