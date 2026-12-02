import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { AppSection } from "@/routes/settings/AppSection";
import { LocaleSection } from "@/routes/settings/LocaleSection";
import { StartupCard } from "@/routes/settings/StartupCard";
import { UpdateCard } from "@/routes/settings/UpdateCard";

/** `/setup/app` — theme/language, country/time zone, updates, a shortcut to release notes (§A2), and launch at
 * Windows startup (only where there is a Run key). The
 * time-sync card moved to Diagnostics › 연결 상태 in §A3, reading its time zone from
 * `useTimeSyncStore` there instead of from this tab's `LocaleSection`. */
export function AppTab() {
  const { t } = useTranslation();

  return (
    // Two columns from xl (the 1280 window): display + region on the left, the update card on the right.
    <div className="grid max-w-6xl grid-cols-1 items-start gap-6 xl:grid-cols-2">
      <div className="space-y-6">
        <AppSection />
        <LocaleSection />
      </div>
      <div className="space-y-6">
        <UpdateCard />
        <Link to="/release-notes" className="text-xs underline">
          {t("Setup_ReleaseNotesLink")}
        </Link>
        <StartupCard />
      </div>
    </div>
  );
}
