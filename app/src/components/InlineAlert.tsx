import { useTranslation } from "react-i18next";
import { CircleX, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/disclosure";
import { TroubleshootLink } from "@/components/TroubleshootLink";
import type { TroubleshootingLink } from "@/manual/troubleshootingLinks";
import type { InlineError } from "@/stores/toastStore";

/**
 * A dialog action's error, shown inside the dialog next to the action (t19-c19b): `role="alert"` (announced
 * once — the matching strip toast is `silent`), danger accent, raw text folded under "Details", dismissible.
 * Without `onDismiss` there is no close button: the alert describes a state that lasts (a policy lock).
 * `link` adds "View troubleshooting" for the error's manual item.
 */
export function InlineAlert({
  error,
  link,
  onDismiss,
}: {
  error: InlineError;
  link?: TroubleshootingLink;
  onDismiss?: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div
      role="alert"
      className="flex items-start gap-2 rounded-md border border-l-4 border-border border-l-[color:var(--danger)] bg-[var(--danger-subtle)] px-3 py-2 text-sm text-foreground"
    >
      <CircleX aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-[color:var(--danger)]" />
      <div className="flex min-w-0 flex-1 flex-col items-start gap-1">
        <span className="wrap-anywhere">{error.message}</span>
        {link && <TroubleshootLink link={link} />}
        {error.detail && (
          <Disclosure summary={t("Toast_Details")} className="w-full text-xs [&>button]:text-xs [&>button]:font-normal">
            <p className="mt-1 whitespace-pre-wrap wrap-anywhere font-mono text-muted-foreground">{error.detail}</p>
          </Disclosure>
        )}
      </div>
      {onDismiss && (
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={onDismiss}
          aria-label={t("InlineAlert_Dismiss")}
          className="text-muted-foreground hover:text-foreground"
        >
          <X aria-hidden="true" className="h-4 w-4" />
        </Button>
      )}
    </div>
  );
}
