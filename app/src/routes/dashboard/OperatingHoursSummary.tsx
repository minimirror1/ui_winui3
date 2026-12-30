import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { CalendarClock, Clock, Cpu, Database, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { localeTag } from "@/i18n";
import { backendGetSettings } from "@/ipc/backend";
import type { OperatingHoursScheduleDto } from "@/ipc/OperatingHoursScheduleDto";
import { opsLoadFromServer } from "@/ipc/operatingHours";
import { getAppSettings } from "@/ipc/settings";
import { completedAtText } from "@/lib/format";
import { opsToday, readApplyRecord, scheduleFingerprint, type OpsApplyRecord } from "@/lib/operatingHoursStatus";
import { storeClockZone, type ParsedStoreTimeZone } from "@/lib/storeRegion";
import { TONE, type StatusTone } from "@/lib/statusTone";
import { minutesToTimeInputValue } from "@/routes/operating-hours/time";
import { requestNavigation } from "@/shell/navigationRequest";

type SummarySource =
  | { kind: "loading" }
  | { kind: "notConfigured" }
  | { kind: "error" }
  | {
      kind: "loaded";
      storeId: string;
      schedule: OperatingHoursScheduleDto;
      fromCache: boolean;
      checkedAt: number;
      zone: ParsedStoreTimeZone | null;
    };

/**
 * Loads the store's schedule once per mount: the configured store id, then the server schedule
 * (the backend falls back to that store's cache). No store → no server call. Device traffic: none.
 * An answer that lands after unmount is dropped.
 */
function useScheduleSource(): SummarySource {
  const [source, setSource] = useState<SummarySource>({ kind: "loading" });
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const settings = await backendGetSettings();
        if (!active) return;
        if (settings.storeId.trim() === "") {
          setSource({ kind: "notConfigured" });
          return;
        }
        const [result, appSettings] = await Promise.all([
          opsLoadFromServer(),
          getAppSettings().catch(() => null),
        ]);
        if (!active) return;
        if (result.code === "store_not_selected") {
          setSource({ kind: "notConfigured" });
        } else if (!result.success || !result.schedule) {
          setSource({ kind: "error" });
        } else {
          setSource({
            kind: "loaded",
            storeId: result.schedule.storeId,
            schedule: result.schedule,
            fromCache: result.fromCache,
            checkedAt: Date.now(),
            // The store's own zone; else the PC's configured PING zone; else the PC clock. The
            // saved country narrows an offset only when it belongs to the schedule's store.
            zone: storeClockZone(
              {
                countryCode: result.schedule.storeId === settings.storeId ? settings.storeCountryCode : null,
                timezone: result.schedule.timezone,
              },
              appSettings?.pingTimeZoneId,
              new Date(),
            ),
          });
        }
      } catch {
        if (active) setSource({ kind: "error" });
      }
    })();
    return () => {
      active = false;
    };
  }, []);
  return source;
}

/** Re-renders once a minute so "영업 중/영업 종료" turns over on time — local only, no IPC. */
function useMinuteClock(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(id);
  }, []);
  return now;
}

/** Never breaks inside: when the row is tight the whole item moves to the next line. */
function Item({ tone, icon, children }: { tone: StatusTone; icon: ReactNode; children: string }) {
  const warn = tone === "caution" || tone === "fault";
  return (
    <span
      className="inline-flex items-center gap-1.5 whitespace-nowrap"
      style={{ color: warn ? TONE[tone].text : undefined }}
      data-tone={tone}
    >
      <span aria-hidden="true" className="shrink-0" style={{ color: warn ? TONE[tone].fill : undefined }}>
        {warn ? <TriangleAlert className="h-3.5 w-3.5" /> : icon}
      </span>
      <span>{children}</span>
    </span>
  );
}

/** "오늘 18:02" / "어제 18:02" / "11월 28일 18:02" on the PC's clock. */
function whenText(at: number, now: Date, language: string, t: TFunction): string {
  const time = completedAtText(at, language);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (at >= startOfToday) return t("Dashboard_Ops_When_Today", { time });
  if (at >= startOfToday - 86_400_000) return t("Dashboard_Ops_When_Yesterday", { time });
  const date = new Intl.DateTimeFormat(localeTag(language), { month: "short", day: "numeric" }).format(at);
  return t("Dashboard_Ops_When_Date", { date, time });
}

function applyLine(
  record: OpsApplyRecord | null,
  source: SummarySource,
  now: Date,
  language: string,
  t: TFunction,
): { tone: StatusTone; text: string } {
  if (!record || (source.kind === "loaded" && record.storeId !== source.storeId)) {
    return { tone: "neutral", text: t("Dashboard_Ops_Apply_Never") };
  }
  if (source.kind === "loaded" && record.scheduleFingerprint !== scheduleFingerprint(source.schedule.days)) {
    return { tone: "caution", text: t("Dashboard_Ops_Apply_Changed") };
  }
  const when = whenText(record.at, now, language, t);
  const okCount = record.total - record.failedIds.length;
  if (!record.ok) {
    return {
      tone: "caution",
      text: t("Dashboard_Ops_Apply_Partial", { when, failed: record.failedIds.length, ok: okCount, total: record.total }),
    };
  }
  return { tone: "neutral", text: t("Dashboard_Ops_Apply_Done", { when, ok: okCount, total: record.total }) };
}

/**
 * One compact row above the device cards: today's hours and whether the store is open now, where
 * the schedule came from, and how the last write to devices went. Calm grey while all is well;
 * caution/fault tones (with an alert icon) only for a cache, a failed load, a partial write or a
 * schedule that changed since it was written.
 */
export function OperatingHoursSummary() {
  const { t, i18n } = useTranslation();
  const source = useScheduleSource();
  const now = useMinuteClock();
  const [record] = useState(readApplyRecord);

  const items: ReactNode[] = [];
  if (source.kind === "loaded") {
    const today = opsToday(source.schedule.days, source.zone, now);
    items.push(
      <Item key="today" tone="neutral" icon={<Clock className="h-3.5 w-3.5" />}>
        {today === null
          ? t("Dashboard_Ops_Today_Unknown")
          : today.phase === "holiday"
            ? t("Dashboard_Ops_Today_Holiday")
            : t("Dashboard_Ops_Today", {
                open: minutesToTimeInputValue(today.openMinutes),
                close: minutesToTimeInputValue(today.closeMinutes),
                phase: t(`Dashboard_Ops_Phase_${today.phase}`),
              })}
      </Item>,
    );
    items.push(
      source.fromCache ? (
        <Item key="source" tone="caution" icon={null}>
          {t("Dashboard_Ops_Source_Cache")}
        </Item>
      ) : (
        <Item key="source" tone="neutral" icon={<Database className="h-3.5 w-3.5" />}>
          {t("Dashboard_Ops_Source_Server", { time: completedAtText(source.checkedAt, i18n.language) })}
        </Item>
      ),
    );
  } else if (source.kind === "loading") {
    items.push(
      <Item key="source" tone="neutral" icon={<Database className="h-3.5 w-3.5" />}>
        {t("Dashboard_Ops_Source_Loading")}
      </Item>,
    );
  } else if (source.kind === "error") {
    items.push(
      <Item key="source" tone="fault" icon={null}>
        {t("Dashboard_Ops_Source_Error")}
      </Item>,
    );
  } else {
    items.push(
      <Item key="source" tone="neutral" icon={<Database className="h-3.5 w-3.5" />}>
        {t("Dashboard_Ops_Source_NotConfigured")}
      </Item>,
    );
  }
  if (source.kind !== "notConfigured" && source.kind !== "loading") {
    const apply = applyLine(record, source, now, i18n.language, t);
    items.push(
      <Item key="apply" tone={apply.tone} icon={<Cpu className="h-3.5 w-3.5" />}>
        {apply.text}
      </Item>,
    );
  }

  return (
    <section
      aria-label={t("Dashboard_Ops_Label")}
      className="flex items-center gap-x-4 rounded-lg border border-border bg-card px-3 py-1.5 text-sm shadow-surface"
    >
      {/* Items wrap whole onto further lines (no ellipsis hides their text); the buttons stay
          on the right, vertically centred against however many lines that takes. */}
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-1">
        <CalendarClock aria-hidden="true" className="h-4 w-4 shrink-0 text-muted-foreground" />
        {items}
      </div>
      <span className="ml-auto flex shrink-0 gap-2 whitespace-nowrap">
        {source.kind === "notConfigured" && (
          <Button variant="outline" size="sm" onClick={() => requestNavigation("/setup/server")}>
            {t("Dashboard_Ops_OpenServerSetup")}
          </Button>
        )}
        <Button variant="outline" size="sm" onClick={() => requestNavigation("/setup/hours")}>
          {t("Dashboard_Ops_Open")}
        </Button>
      </span>
    </section>
  );
}
