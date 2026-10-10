import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { AppSection } from "@/routes/settings/AppSection";
import { LocaleSection } from "@/routes/settings/LocaleSection";
import { TimeSyncCard } from "@/routes/settings/TimeSyncCard";

/** `/setup/app` — theme/language, country/time zone, the time-sync card (moves to Diagnostics in
 * §A3), and a shortcut to release notes (§A2). */
export function AppTab() {
  const { t } = useTranslation();
  const [timeZoneId, setTimeZoneId] = useState("Asia/Seoul");

  return (
    <div className="max-w-2xl space-y-6">
      <AppSection />
      <LocaleSection onTimeZoneChange={setTimeZoneId} />
      <TimeSyncCard timeZoneId={timeZoneId} />
      <Link to="/release-notes" className="text-xs underline">
        {t("Setup_ReleaseNotesLink")}
      </Link>
    </div>
  );
}
