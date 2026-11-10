import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { AppSection } from "@/routes/settings/AppSection";
import { LocaleSection } from "@/routes/settings/LocaleSection";
import { UpdateCard } from "@/routes/settings/UpdateCard";

/** `/setup/app` — theme/language, country/time zone, updates, and a shortcut to release notes (§A2). The
 * time-sync card moved to Diagnostics › 연결 상태 in §A3, reading its time zone from
 * `useTimeSyncStore` there instead of from this tab's `LocaleSection`. */
export function AppTab() {
  const { t } = useTranslation();

  return (
    <div className="max-w-2xl space-y-6">
      <AppSection />
      <LocaleSection />
      <UpdateCard />
      <Link to="/release-notes" className="text-xs underline">
        {t("Setup_ReleaseNotesLink")}
      </Link>
    </div>
  );
}
