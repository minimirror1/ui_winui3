import { CircleHelp } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import type { ScreenKey } from "@/manual";
import { useHelpStore } from "@/stores/helpStore";

/** Per-page `?` button next to a page/tab header — opens `HelpSheet` for that screen's topic. */
export function HelpButton({ screenKey }: { screenKey: ScreenKey }) {
  const { t } = useTranslation();
  const open = useHelpStore((state) => state.open);
  const label = t("Help_ButtonLabel");

  return (
    <Button
      variant="ghost"
      size="sm"
      aria-label={label}
      title={label}
      className="h-8 w-8 p-0"
      onClick={() => open({ screenKey })}
    >
      <CircleHelp size={16} aria-hidden="true" />
    </Button>
  );
}
