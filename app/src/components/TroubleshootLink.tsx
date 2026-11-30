import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import type { TroubleshootingLink } from "@/manual/troubleshootingLinks";
import { useHelpStore } from "@/stores/helpStore";

/**
 * "오류 해결 보기" — opens the HelpSheet on the troubleshooting item for a failure shown next to it.
 * Pass a link from `manual/troubleshootingLinks.ts`, never a literal anchor.
 */
export function TroubleshootLink({ link, className }: { link: TroubleshootingLink; className?: string }) {
  const { t } = useTranslation();
  return (
    <Button
      variant="link"
      size="inline"
      className={className ? `text-xs ${className}` : "text-xs"}
      aria-description={t("Troubleshoot_ViewLink_Aria")}
      onClick={() => useHelpStore.getState().open(link)}
    >
      {t("Troubleshoot_ViewLink")}
    </Button>
  );
}
