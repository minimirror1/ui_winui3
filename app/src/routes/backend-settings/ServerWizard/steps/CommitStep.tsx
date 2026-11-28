import { useTranslation } from "react-i18next";
import { CheckCircle2, Circle, Loader2, XCircle } from "lucide-react";
import { useBackendSettingsStore } from "@/stores/backendSettingsStore";
import type { CommitAction } from "../commitPlan";
import { hostOf, type StepProps } from "../constants";
import { ErrorBlock, type ErrorVariant } from "../ErrorBlock";
import { keptList } from "../format";
import type { StepId } from "../machine";
import type { CommitRunnerState, ItemStatus } from "../useCommitRunner";
import { WizardFrame } from "../WizardFrame";

const ICON: Record<ItemStatus, typeof Circle> = {
  pending: Circle,
  running: Loader2,
  done: CheckCircle2,
  error: XCircle,
};

/** Which screen fixes a failed item, and which `해결 방법` wording fits it. */
const FIX: Partial<Record<CommitAction, { step: StepId; variant: ErrorVariant }>> = {
  createStore: { step: "store", variant: "Store" },
  createPc: { step: "pc", variant: "Pc" },
  updatePc: { step: "pc", variant: "Pc" },
  createObjects: { step: "devices", variant: "Object" },
};

/** Screen 6b (§B.8): the commit runner's progress list, and on failure a retry that resumes. */
export function CommitStep({
  state,
  dispatch,
  runner,
  onRetry,
}: StepProps & { runner: CommitRunnerState; onRetry: () => void }) {
  const { t } = useTranslation();
  const apiKeyPresent = useBackendSettingsStore((s) => s.apiKeyPresent);
  const failure = runner.failure;
  const kept = keptList(state.created, t);
  const fix = failure ? FIX[failure.action] : undefined;

  return (
    <WizardFrame
      mode={state.mode}
      step="commit"
      title={failure ? t("RegWizard_Commit_FailedTitle") : t("RegWizard_Commit_Title")}
      primary={failure ? { label: t("RegWizard_Action_Retry"), onClick: onRetry } : undefined}
      secondary={failure ? { label: t("RegWizard_Commit_BackToSteps"), onClick: () => dispatch({ type: "COMMIT_ABORT" }) } : undefined}
    >
      <ol role="status" className="space-y-2">
        {runner.items.map((item) => {
          const status = runner.statuses[item.action] ?? "pending";
          const Icon = ICON[status];
          const label =
            item.action === "createObjects"
              ? t("RegWizard_Commit_Item_createObjects", { done: runner.objectsDone, total: item.total ?? 0 })
              : t(`RegWizard_Commit_Item_${item.action}`);
          return (
            <li key={item.action} className="flex items-center gap-2 text-sm">
              <Icon
                size={16}
                aria-hidden="true"
                className={
                  status === "done"
                    ? "text-[var(--conn-success-fg)]"
                    : status === "error"
                      ? "text-[var(--conn-critical)]"
                      : status === "running"
                        ? "animate-spin"
                        : "text-[hsl(var(--muted-foreground))]"
                }
              />
              <span>{label}</span>
              <span className="text-xs text-[hsl(var(--muted-foreground))]">— {t(`RegWizard_Commit_Status_${status}`)}</span>
            </li>
          );
        })}
      </ol>

      {failure && (
        <>
          <ErrorBlock
            error={failure.error}
            variant={fix?.variant}
            host={hostOf(state.server.baseUrl)}
            apiKeyPresent={apiKeyPresent}
            actions={{
              onRetry,
              onReenterKey: () => dispatch({ type: "GOTO", step: "key", returnToReview: true }),
              onGoto: fix ? () => dispatch({ type: "GOTO", step: fix.step, returnToReview: true }) : undefined,
            }}
          />
          {kept && <p className="text-sm">{t("RegWizard_Commit_Kept", { list: kept })}</p>}
        </>
      )}
    </WizardFrame>
  );
}
