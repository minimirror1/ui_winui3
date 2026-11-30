import i18n from "@/i18n";
import type { TroubleshootingLink } from "@/manual/troubleshootingLinks";
import { useHelpStore } from "@/stores/helpStore";
import type { ToastAction } from "@/stores/toastStore";

/**
 * `TroubleshootLink`'s toast form (Toast v2 `action`): "오류 해결 보기" opens the HelpSheet on the
 * item; the toast dismisses itself when it runs. Only for toasts that have no other action.
 */
export function troubleshootToastAction(link: TroubleshootingLink): ToastAction {
  return { label: i18n.t("Troubleshoot_ViewLink"), onClick: () => useHelpStore.getState().open(link) };
}
