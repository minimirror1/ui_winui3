import { useEffect } from "react";
import { useSearchParams } from "react-router";
import { useTranslation } from "react-i18next";
import { Info } from "lucide-react";
import { Tab, TabList, TabPanel, Tabs } from "@/components/ui/tabs";
import OperatingHoursRoute from "@/routes/operating-hours";
import { DateOverrideTab } from "@/routes/operating-hours/dateOverride/DateOverrideTab";
import { openOverrideCount } from "@/routes/operating-hours/dateOverride/model";
import { useDateOverrideStore } from "@/stores/dateOverride";

type HoursView = "weekly" | "overrides";

/**
 * `/setup/hours` — the Operating Hours page as two views: the weekly schedule, and 「날짜별 예외」
 * (`?view=overrides`, with `&override=<id>` to open one). The weekly view stays mounted behind the other, so its
 * unsaved edits survive a look at the overrides. The Setup tab bar already names the section (§A2).
 */
export function HoursTab() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const view: HoursView = params.get("view") === "overrides" ? "overrides" : "weekly";
  const count = useDateOverrideStore((state) => openOverrideCount(state.snapshot));
  const load = useDateOverrideStore((state) => state.load);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <Tabs
      value={view}
      onValueChange={(next: HoursView) => setParams({ view: next }, { replace: true })}
      idBase="hours"
      variant="segmented"
    >
      <div className="mx-auto w-full max-w-7xl space-y-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <TabList label={t("Setup_Tab_Hours")}>
            <Tab value="weekly">{t("OperatingHours_Subtab_Weekly")}</Tab>
            <Tab value="overrides">
              {t("OperatingHours_Subtab_DateOverride")}
              {count > 0 && (
                <span className="rounded-full bg-primary-subtle px-1.5 text-xs font-semibold tabular-nums text-primary">
                  {count}
                </span>
              )}
            </Tab>
          </TabList>
          <p className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            <Info size={13} aria-hidden="true" className="shrink-0" />
            {t("OperatingHours_Subtab_Hint_ThisPcOnly")}
          </p>
        </div>
        <TabPanel value="weekly" keepMounted>
          <OperatingHoursRoute />
        </TabPanel>
        <TabPanel value="overrides">
          <DateOverrideTab focusedId={params.get("override")} />
        </TabPanel>
      </div>
    </Tabs>
  );
}
