import { useTranslation } from "react-i18next";
import { cn } from "@/lib/cn";
import { durationText, phaseLabelKey, statusCodeText, timestampText } from "@/lib/backendTraffic";
import { classifyServerError, serverErrorMessageKey, serverErrorRawDetail } from "@/lib/serverErrorText";
import type { BackendTrafficEntryDto } from "@/ipc/BackendTrafficEntryDto";

/** A 2xx response or an outbound request never carries a raw error body — nothing to translate. */
function isFailureEntry(entry: BackendTrafficEntryDto): boolean {
  if (entry.phase === "Request") {
    return false;
  }
  return entry.statusCode === null || entry.statusCode < 200 || entry.statusCode >= 300;
}

/** True for a status code outside 2xx — the only codes that get a colour (ISA-101). */
function isAbnormalStatus(statusCode: number | null): boolean {
  return statusCode !== null && (statusCode < 200 || statusCode >= 300);
}

/**
 * Column widths shared by the header (`TrafficList`) and every row, so the two cannot drift. Path and
 * message split the leftover width 2:1 (so a 960px window still shows the path). Numbers
 * (status, duration) are right-aligned; the header cells are `whitespace-nowrap`, so "소요 시간" never
 * breaks across two lines.
 */
export const COLUMN_CLASS = {
  time: "w-[92px] shrink-0",
  phase: "w-[64px] shrink-0",
  method: "w-[56px] shrink-0",
  path: "min-w-0 flex-[2_1_160px]",
  status: "w-[52px] shrink-0 text-right",
  duration: "w-[80px] shrink-0 text-right",
  message: "min-w-0 flex-[1_1_120px]",
} as const;

/** Height every traffic row is laid out at, in px. The virtualizer needs it up front. */
export const TRAFFIC_ROW_HEIGHT = 24;

/**
 * Port of the `ListView.ItemTemplate` row (`ServerMonitorPage.xaml:154-176`): Time / Phase / Method
 * / Path / Status / Duration / Message, fixed-width columns except Path (grows) and Message
 * (trims).
 */
export function TrafficRow({
  entry,
  selected,
  onToggle,
}: {
  entry: BackendTrafficEntryDto;
  selected: boolean;
  onToggle: () => void;
}) {
  const { t } = useTranslation();

  // Non-2xx/error entries carry the raw response body or transport message (e.g. a JSON
  // `{"errorCode":"UNAUTHORIZED",...}` body or a raw HTML error page) — show the friendly Korean
  // summary instead, keeping the raw text one hover away in the `title` tooltip.
  const failure = isFailureEntry(entry);
  const messageText = failure
    ? t(serverErrorMessageKey(classifyServerError(entry.statusCode, entry.message)))
    : entry.message;
  const rawDetail = failure ? serverErrorRawDetail(entry.message) : null;

  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={selected}
      className={cn(
        "flex w-full items-center gap-3 px-4 text-left font-mono text-xs tabular-nums",
        selected ? "bg-primary-subtle" : "hover:bg-muted",
      )}
      style={{ height: TRAFFIC_ROW_HEIGHT }}
    >
      <span className={cn(COLUMN_CLASS.time, "whitespace-nowrap text-muted-foreground")}>
        {timestampText(entry.timestampMs)}
      </span>
      <span className={cn(COLUMN_CLASS.phase, "font-sans")}>{t(phaseLabelKey(entry.phase))}</span>
      <span className={COLUMN_CLASS.method}>{entry.method}</span>
      <span className={cn(COLUMN_CLASS.path, "truncate")}>{entry.path}</span>
      <span
        className={cn(
          COLUMN_CLASS.status,
          isAbnormalStatus(entry.statusCode) && "font-semibold text-[var(--conn-critical)]",
        )}
      >
        {statusCodeText(entry.statusCode)}
      </span>
      <span className={cn(COLUMN_CLASS.duration, "whitespace-nowrap")}>
        {durationText(entry.durationMs)}
      </span>
      <span
        className={cn(COLUMN_CLASS.message, "truncate font-sans text-muted-foreground")}
        title={rawDetail ?? undefined}
      >
        {messageText}
      </span>
    </button>
  );
}
