import { useId } from "react";
import { useTranslation } from "react-i18next";
import { Download, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/cn";
import {
  isEqualTimeDay,
  selectServerEditLocked,
  useOperatingHoursStore,
  type OpsServerEditLock,
} from "@/stores/operatingHoursStore";
import { ApplyToDaysForm } from "./ApplyToDaysForm";
import { dayLabelKey, OPS_DAY_GRID, OPS_DAY_META } from "./dayMeta";
import { opsErrorKey } from "./opsErrorKey";
import { minutesToTimeInputValue, modifiedAtText, timeInputValueToMinutes } from "./time";

/** What the one line in the context row says while the rows are held still, by what holds them. */
const EDIT_LOCK_KEY: Record<OpsServerEditLock, string> = {
  loading: "OperatingHours_Server_EditLocked_Loading",
  pushing: "OperatingHours_Server_EditLocked_Pushing",
};

/** A status line's hover text: the line, then the backend's own (English) words when there are any. */
function withBackendDetail(text: string, detail: string): string {
  return detail.trim() ? `${text} · ${detail.trim()}` : text;
}

/**
 * Port of the server pane (`OperatingHoursSyncPage.xaml:117-346`,
 * `OperatingHoursSyncViewModel.cs:305-341`) — `TimePicker` becomes a plain `<input type="time">`
 * per day, the "휴무" toggle button becomes [`Switch`]. Cache-fallback stays visible as a banner
 * rather than being folded into the status line, so it survives a glance. [`ApplyToDaysForm`]
 * under the table takes one time and writes it to the days the operator picks; the rows above
 * stay editable one by one.
 *
 * A row that is not closed but opens and closes at the same minute (`isEqualTimeDay`) is marked
 * invalid and named in a message under the table (not inside the row, so every row keeps the height
 * of the device row beside it), and while one exists "서버로 전송" stays off — and, through the
 * store, so do the device sends. The row keeps what was typed: the "휴무" switch is the only way to close a day.
 *
 * While a load or a save is in flight (`selectServerEditLocked`) the rows and the form's apply
 * button are off, and one line in the context row says why: whatever lands replaces every row, so
 * an edit made meanwhile would vanish without a word.
 *
 * Four direct children, one per row of the grid the section shares with `DevicePane`
 * (`grid-rows-subgrid`): header, context, day table, form. Anything conditional lives inside one of
 * them, so the two panes' rows stay at the same heights.
 */
export function ServerPane() {
  const { t, i18n } = useTranslation();
  const equalTimesId = useId();
  const editLockId = useId();
  const storeId = useOperatingHoursStore((state) => state.storeId);
  const serverDays = useOperatingHoursStore((state) => state.serverDays);
  const schedule = useOperatingHoursStore((state) => state.schedule);
  const loadStatus = useOperatingHoursStore((state) => state.loadStatus);
  const isFromCache = useOperatingHoursStore((state) => state.isFromCache);
  const serverStatusMessage = useOperatingHoursStore((state) => state.serverStatusMessage);
  const serverStatusCode = useOperatingHoursStore((state) => state.serverStatusCode);
  const pushing = useOperatingHoursStore((state) => state.pushing);
  const editLock = useOperatingHoursStore(selectServerEditLocked);
  const loadFromServer = useOperatingHoursStore((state) => state.loadFromServer);
  const pushToServer = useOperatingHoursStore((state) => state.pushToServer);
  const setServerDay = useOperatingHoursStore((state) => state.setServerDay);

  const isLoading = loadStatus === "loading";
  const isLoaded = loadStatus === "loaded";
  const editLockedBy = editLock ? editLockId : undefined;
  const equalTimeDayMessageId = (dayKey: string) => `${equalTimesId}-${dayKey}`;
  const equalTimeDays = serverDays.filter(isEqualTimeDay);
  const firstEqualTimeDay = equalTimeDays[0];

  // The lines themselves stay in the UI language; the backend's raw message is only in the hover text.
  const cacheText = t("OperatingHours_Server_LoadedFromCache");
  const loadedText = t("OperatingHours_Server_LoadedFromServer");
  const errorKey = opsErrorKey(serverStatusCode);
  const errorText = errorKey ? t(errorKey) : t("OperatingHours_Error_LoadFailed");
  const errorTitle = errorKey ? errorText : withBackendDetail(errorText, serverStatusMessage);

  const storeInfoParts = [schedule?.storeName, schedule?.timezone].filter((part): part is string => Boolean(part));
  const modifiedAt = schedule?.modifiedAt ?? null;

  return (
    <section className="row-span-4 grid grid-cols-1 grid-rows-subgrid gap-y-4 rounded-lg border border-[hsl(var(--border))] border-t-2 border-t-[var(--ops-server-panel-border)] p-4">
      {/* Title and buttons share one line once the card is wide enough (a container query, so the sidebar counts); the meta
          line runs under both. The container is this wrapper, not the section: containment would turn its subgrid into a plain grid. */}
      <div className="@container">
        <div className="grid grid-cols-1 items-center gap-x-3 @lg:grid-cols-[minmax(0,1fr)_auto]">
          <div className="flex min-w-0 items-center gap-2 @lg:col-start-1 @lg:row-start-1">
            <span className="whitespace-nowrap rounded bg-[var(--ops-server-chip-bg)] px-[7px] py-[3px] text-[11px] font-semibold text-[var(--ops-server-accent)]">
              {t("OperatingHours_Server_Badge")}
            </span>
            <h2 className="whitespace-nowrap text-sm font-semibold">{t("OperatingHours_Server_Title")}</h2>
          </div>
          {(storeInfoParts.length > 0 || modifiedAt) && (
            <p className="text-xs text-[hsl(var(--muted-foreground))] @lg:col-span-2 @lg:row-start-2">
              {storeInfoParts.join(" · ")}
              {modifiedAt && (
                <>
                  {storeInfoParts.length > 0 && " · "}
                  <time dateTime={modifiedAt} title={modifiedAt} className="whitespace-nowrap">
                    {t("OperatingHours_Server_ModifiedAt", {
                      date: modifiedAtText(modifiedAt, i18n.language, schedule?.timezone ?? null),
                    })}
                  </time>
                </>
              )}
            </p>
          )}
          <div className="mt-2 flex flex-wrap gap-2 @lg:col-start-2 @lg:row-start-1 @lg:mt-0">
            <Button
              variant="outline"
              size="sm"
              disabled={isLoading}
              onClick={() => void loadFromServer()}
              className="shrink-0"
            >
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <Download size={13} aria-hidden="true" />
                {t("OperatingHours_Server_LoadButton")}
              </span>
            </Button>
            <Button
              size="sm"
              disabled={pushing || firstEqualTimeDay !== undefined}
              aria-describedby={firstEqualTimeDay ? equalTimeDayMessageId(firstEqualTimeDay.dayKey) : undefined}
              onClick={() => void pushToServer()}
              className="shrink-0"
            >
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <Upload size={13} aria-hidden="true" />
                {t("OperatingHours_Server_PushButton")}
              </span>
            </Button>
          </div>
        </div>
      </div>

      <div className="flex items-center justify-between gap-x-3 self-end">
        {/* Plain text, not a read-only input: nothing here is editable (the store is picked in 매장·서버), so it stays out of the Tab order. */}
        <p className="flex shrink-0 items-center gap-2 text-sm">
          <span className="whitespace-nowrap text-xs text-[hsl(var(--muted-foreground))]">{t("OperatingHours_Server_StoreId")}</span>
          <span className="font-mono">{storeId || "—"}</span>
        </p>
        {/* One line beside the store ID, as tall as the device pane's toolbar: each status is cut to fit and keeps its whole text in `title`. */}
        <div className="min-w-0 space-y-1 text-right">
          {isLoaded && isFromCache && (
            <p title={withBackendDetail(cacheText, serverStatusMessage)} className="truncate rounded-md bg-[hsl(var(--muted))] px-3 py-2 text-left text-xs">
              {cacheText}
            </p>
          )}
          {isLoaded && !isFromCache && (
            <p title={loadedText} className="truncate text-xs text-[hsl(var(--muted-foreground))]">
              {loadedText}
            </p>
          )}
          {loadStatus === "error" && (
            <p title={errorTitle} className="truncate text-xs text-[hsl(var(--destructive,0_84%_60%))]">
              {errorText}
            </p>
          )}
          {editLock && (
            <p id={editLockId} title={t(EDIT_LOCK_KEY[editLock])} className="truncate text-xs text-[hsl(var(--muted-foreground))]">
              {t(EDIT_LOCK_KEY[editLock])}
            </p>
          )}
        </div>
      </div>

      <div className="space-y-2">
        <div className={cn(OPS_DAY_GRID, "text-xs font-medium text-[hsl(var(--muted-foreground))]")}>
          <span>{t("OperatingHours_Column_Day")}</span>
          <span>{t("OperatingHours_Column_Open")}</span>
          <span>{t("OperatingHours_Column_Close")}</span>
          <span>{t("OperatingHours_Column_Closed")}</span>
        </div>
        <div className="space-y-1">
          {OPS_DAY_META.map((meta) => {
            const day = serverDays.find((d) => d.dayKey === meta.key);
            if (!day) {
              return null;
            }
            const equalTimes = isEqualTimeDay(day);
            const messageId = equalTimeDayMessageId(meta.key);
            // While the rows are held still that is the reason given; the row's own message is back with the editors.
            const describedBy = editLockedBy ?? (equalTimes ? messageId : undefined);
            const dayLabel = t(dayLabelKey(meta.key));
            return (
              <div key={meta.key} className={OPS_DAY_GRID}>
                <span className="text-sm">{dayLabel}</span>
                {/* A closed day shows "휴무" where its times would be; the inputs stay (hidden) so their values and wiring do not change. */}
                <div className="relative col-span-2 grid grid-cols-subgrid">
                  <Input
                    type="time"
                    aria-label={`${dayLabel} ${t("OperatingHours_Column_Open")}`}
                    className={day.isClosed ? "invisible" : undefined}
                    disabled={day.isClosed || editLock !== null}
                    value={minutesToTimeInputValue(day.openMinutes)}
                    aria-invalid={equalTimes || undefined}
                    aria-describedby={describedBy}
                    onChange={(event) =>
                      setServerDay(meta.key, { openMinutes: timeInputValueToMinutes(event.target.value) })
                    }
                  />
                  <Input
                    type="time"
                    aria-label={`${dayLabel} ${t("OperatingHours_Column_Close")}`}
                    className={day.isClosed ? "invisible" : undefined}
                    disabled={day.isClosed || editLock !== null}
                    value={minutesToTimeInputValue(day.closeMinutes)}
                    aria-invalid={equalTimes || undefined}
                    aria-describedby={describedBy}
                    onChange={(event) =>
                      setServerDay(meta.key, { closeMinutes: timeInputValueToMinutes(event.target.value) })
                    }
                  />
                  {day.isClosed && (
                    <span className="absolute inset-0 flex items-center border border-transparent px-2 text-sm text-[hsl(var(--muted-foreground))]">
                      {t("OperatingHours_ClosedValue")}
                    </span>
                  )}
                </div>
                <Switch
                  checked={day.isClosed}
                  disabled={editLock !== null}
                  onCheckedChange={(checked) => setServerDay(meta.key, { isClosed: checked })}
                  aria-label={t("OperatingHours_Column_Closed")}
                  aria-describedby={editLockedBy}
                />
              </div>
            );
          })}
        </div>
        {equalTimeDays.length > 0 && (
          <div className="space-y-1 px-1">
            {equalTimeDays.map((day) => (
              <p
                key={day.dayKey}
                id={equalTimeDayMessageId(day.dayKey)}
                role="alert"
                className="break-keep text-xs text-[var(--conn-critical)]"
              >
                {`${t(dayLabelKey(day.dayKey))}: ${t("OperatingHours_Error_EqualTimes", { closed: t("OperatingHours_Column_Closed") })}`}
              </p>
            ))}
          </div>
        )}
      </div>

      <ApplyToDaysForm lockReason={editLock ? { id: editLockId, text: t(EDIT_LOCK_KEY[editLock]) } : undefined} />
    </section>
  );
}
