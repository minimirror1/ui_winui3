import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { AlertTriangle, XCircle } from "lucide-react";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/disclosure";
import { TroubleshootLink } from "@/components/TroubleshootLink";
import { WIZARD_ERROR_LINKS } from "@/manual/troubleshootingLinks";
import { serverErrorRawDetail } from "@/lib/serverErrorText";
import type { WizardError, WizardErrorKey } from "./classifyWizardError";

/** Picks the context-specific `해결 방법` line where §C.2 has one. */
export type ErrorVariant = "Server" | "Store" | "Pc" | "Object";

export interface ErrorActions {
  onRetry?: () => void;
  onReenterKey?: () => void;
  onResetUrl?: () => void;
  onRefresh?: () => void;
  /** `목록에서 고르기` (Conflict) / `해당 단계로 가기` (BadRequest). */
  onGoto?: () => void;
}

type ActionId = "retry" | "reenterKey" | "resetUrl" | "refresh" | "pickFromList" | "gotoStep" | "copy" | "diagnostics";

/** §C.2's `행동 버튼` column. A button whose handler the screen did not pass is not shown. */
const ACTIONS: Record<WizardErrorKey, ActionId[]> = {
  Unauthorized: ["reenterKey"],
  Forbidden: ["retry", "copy"],
  Network: ["retry", "diagnostics"],
  Timeout: ["retry"],
  Tls: ["retry", "diagnostics"],
  BadUrl: ["resetUrl"],
  Insecure: [],
  NotFound: ["refresh", "resetUrl", "retry"],
  Conflict: ["pickFromList"],
  BadRequest: ["gotoStep", "copy"],
  Server: ["retry"],
  Offline: ["retry"],
  InvalidResponse: ["retry", "diagnostics"],
  KeyStore: ["retry"],
  Unknown: ["retry", "copy"],
};

/**
 * §C block: `[icon] cause` / `how to fix` / action buttons / raw text folded under `자세히 보기`.
 * `role="alert"` (a warning-only `Insecure` block is `role="status"`). The raw text is whatever the
 * server or transport said — it never carries a key, and screens scrub the typed key before it
 * gets here anyway.
 */
export function ErrorBlock({
  error,
  variant,
  host,
  apiKeyPresent,
  actions = {},
}: {
  error: WizardError;
  variant?: ErrorVariant;
  host?: string;
  apiKeyPresent?: boolean;
  actions?: ErrorActions;
}) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const warning = error.key === "Insecure";
  const title = t(`RegWizard_Err_${error.key}_Title`);
  const genericSolution = `RegWizard_Err_${error.key}_Solution`;
  const solution = t(variant ? `${genericSolution}_${variant}` : genericSolution, {
    host: host || "-",
    defaultValue: t(genericSolution, { host: host || "-" }),
  });
  const raw = serverErrorRawDetail(error.raw);

  // NotFound shows only the first applicable of refresh / reset / retry.
  let ids = ACTIONS[error.key];
  if (error.key === "NotFound") {
    const first = ids.find((id) => (id === "refresh" && actions.onRefresh) || (id === "resetUrl" && actions.onResetUrl) || (id === "retry" && actions.onRetry));
    ids = first ? [first] : [];
  }

  const copyHelp = async () => {
    const lines = [
      title,
      solution,
      `${t("RegWizard_Copy_Time")}: ${new Date().toISOString()}`,
      `${t("RegWizard_Copy_Host")}: ${host || "-"}`,
      `${t("RegWizard_Copy_KeyPresent")}: ${apiKeyPresent ? t("RegWizard_Copy_Yes") : t("RegWizard_Copy_No")}`,
    ];
    if (raw) {
      lines.push(`${t("RegWizard_Copy_Raw")}: ${raw}`);
    }
    try {
      await writeText(lines.join("\n"));
      setCopied(true);
    } catch {
      // No clipboard (web preview) — the details fold below still shows the text.
    }
  };

  const button = (id: ActionId) => {
    switch (id) {
      case "retry":
        return actions.onRetry && <Button key={id} size="sm" onClick={actions.onRetry}>{t("RegWizard_Action_Retry")}</Button>;
      case "reenterKey":
        return actions.onReenterKey && <Button key={id} size="sm" onClick={actions.onReenterKey}>{t("RegWizard_Action_ReenterKey")}</Button>;
      case "resetUrl":
        return actions.onResetUrl && <Button key={id} size="sm" onClick={actions.onResetUrl}>{t("RegWizard_Action_ResetUrl")}</Button>;
      case "refresh":
        return actions.onRefresh && <Button key={id} size="sm" onClick={actions.onRefresh}>{t("RegWizard_Action_Refresh")}</Button>;
      case "pickFromList":
        return actions.onGoto && <Button key={id} size="sm" onClick={actions.onGoto}>{t("RegWizard_Action_PickFromList")}</Button>;
      case "gotoStep":
        return actions.onGoto && <Button key={id} size="sm" onClick={actions.onGoto}>{t("RegWizard_Action_GotoStep")}</Button>;
      case "copy":
        return (
          <Button key={id} size="sm" variant="outline" onClick={() => void copyHelp()}>
            {copied ? t("RegWizard_Action_Copied") : t("RegWizard_Action_CopyHelp")}
          </Button>
        );
      case "diagnostics":
        return (
          <Link key={id} to="/diagnostics/status" className="inline-flex h-8 items-center px-2.5 text-xs underline">
            {t("RegWizard_Action_OpenDiagnostics")}
          </Link>
        );
    }
  };

  const Icon = warning ? AlertTriangle : XCircle;
  return (
    <div
      role={warning ? "status" : "alert"}
      className="space-y-2 rounded-md border p-3"
      style={{
        borderColor: warning ? "var(--conn-caution-fg)" : "var(--conn-critical)",
        background: warning ? "var(--conn-caution-bg)" : undefined,
      }}
    >
      <p className="flex items-center gap-2 text-sm font-semibold">
        <Icon size={16} aria-hidden="true" className={warning ? "text-[var(--conn-caution-fg)]" : "text-[var(--conn-critical)]"} />
        {title}
      </p>
      <p className="text-sm">{solution}</p>
      <div className="flex flex-wrap items-center gap-2">
        {ids.map(button)}
        <TroubleshootLink link={WIZARD_ERROR_LINKS[error.key]} />
      </div>
      {raw && (
        <Disclosure summary={t("RegWizard_Action_Details")} className="text-xs">
          <p className="mt-1 break-all font-mono text-xs text-muted-foreground">{raw}</p>
        </Disclosure>
      )}
    </div>
  );
}
