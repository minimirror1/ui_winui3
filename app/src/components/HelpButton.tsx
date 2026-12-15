import { CircleHelp } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import type { ScreenKey } from "@/manual";
import { useHelpStore } from "@/stores/helpStore";

/** Per-page `?` button next to a page/tab header — opens `HelpSheet` for that screen's topic (at `anchor`, if given). */
export function HelpButton({ screenKey, anchor }: { screenKey: ScreenKey; anchor?: string }) {
  const { t } = useTranslation();
  const open = useHelpStore((state) => state.open);
  const label = t("Help_ButtonLabel");

  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={label}
      title={label}
      onClick={() => open({ screenKey, anchor })}
    >
      <CircleHelp size={16} aria-hidden="true" />
    </Button>
  );
}
