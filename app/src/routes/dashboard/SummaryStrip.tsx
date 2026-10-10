import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/cn";
import type { DeviceSummary } from "@/lib/deviceSummary";

function Chip({ critical, children }: { critical?: boolean; children: ReactNode }) {
  return (
    <span
      className={cn(
        "shrink-0 rounded-full border px-2.5 py-1 text-xs",
        critical
          ? "border-[var(--conn-critical)] text-[var(--conn-critical)]"
          : "border-[hsl(var(--border))] text-[hsl(var(--muted-foreground))]",
      )}
    >
      {children}
    </span>
  );
}

/** Operations-overview strip above the dashboard grid (§A6) — text first, colour only reinforces. */
export function SummaryStrip({ summary }: { summary: DeviceSummary }) {
  const { t } = useTranslation();

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Chip>{t("Dashboard_Summary_Playing", { count: summary.playing })}</Chip>
      {summary.paused > 0 && (
        <Chip>{t("Dashboard_Summary_Paused", { count: summary.paused })}</Chip>
      )}
      <Chip>{t("Dashboard_Summary_Stopped", { count: summary.stopped })}</Chip>
      <Chip critical={summary.noResponse > 0}>
        {t("Dashboard_Summary_NoResponse", { count: summary.noResponse })}
      </Chip>
      <Chip critical={summary.error > 0}>
        {t("Dashboard_Summary_Error", { count: summary.error })}
      </Chip>
      <Chip>{t("Dashboard_Summary_PowerOff", { count: summary.powerOff })}</Chip>
    </div>
  );
}
