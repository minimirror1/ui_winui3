import { Fragment, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { CircleX, Download, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { TroubleshootLink } from "@/components/TroubleshootLink";
import { TONE } from "@/lib/statusTone";
import { OPS_LINKS } from "@/manual/troubleshootingLinks";
import { useOperatingHoursStore } from "@/stores/operatingHoursStore";
import { opsErrorKey } from "../opsErrorKey";
import { clockTimeText, modifiedAtText } from "../time";

/** A status line's hover text: the line, then the backend's own (English) words when there are any. */
function withBackendDetail(text: string, detail: string): string {
  return detail.trim() ? `${text} · ${detail.trim()}` : text;
}

/** The meta line's parts, a dot between each two that are there (never before the first). */
function MetaLine({ children }: { children: ReactNode[] }) {
  // Anything falsy (`""` from `storeName && …` included) is no part, and gets no dot.
  return children
    .filter(Boolean)
    .map((part, index) => (
      <Fragment key={index}>
        {index > 0 && <span aria-hidden="true">·</span>}
        {part}
      </Fragment>
    ));
}

/**
 * The server pane's first grid row: chip, title, "서버에서 불러오기" (asking first over edits, `LOAD_DISCARD_COPY`),
 * and the one meta line — store name, ID, time zone, last change, and how the rows got here. `onLoad` is the load
 * already wrapped in the pane's leave guard (whose dialog stays the pane's last child).
 */
export function ServerPaneHeader({ onLoad }: { onLoad: () => void }) {
  const { t, i18n } = useTranslation();
  const storeId = useOperatingHoursStore((state) => state.storeId);
  const schedule = useOperatingHoursStore((state) => state.schedule);
  const loadStatus = useOperatingHoursStore((state) => state.loadStatus);
  const isFromCache = useOperatingHoursStore((state) => state.isFromCache);
  const serverStatusMessage = useOperatingHoursStore((state) => state.serverStatusMessage);
  const serverStatusCode = useOperatingHoursStore((state) => state.serverStatusCode);
  const serverSavedAt = useOperatingHoursStore((state) => state.serverSavedAt);

  const isLoading = loadStatus === "loading";
  const isLoaded = loadStatus === "loaded";

  // The lines themselves stay in the UI language; the backend's raw message is only in the hover text.
  const cacheText = t("OperatingHours_Server_LoadedFromCache");
  const loadedText = t("OperatingHours_Server_LoadedFromServer");
  const errorKey = opsErrorKey(serverStatusCode);
  const errorText = errorKey ? t(errorKey) : t("OperatingHours_Error_LoadFailed");
  const errorTitle = errorKey ? errorText : withBackendDetail(errorText, serverStatusMessage);

  const modifiedAt = schedule?.modifiedAt ?? null;
  const savedText =
    serverSavedAt !== null ? t("OperatingHours_Server_SavedAt", { time: clockTimeText(serverSavedAt).slice(0, 5) }) : null;

  return (
    <div className="space-y-0.5">
      <div className="flex min-h-9 flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="whitespace-nowrap rounded bg-[var(--ops-server-chip-bg)] px-[7px] py-[3px] text-2xs font-semibold text-[var(--ops-server-chip-fg)]">
            {t("OperatingHours_Server_Badge")}
          </span>
          <h2 className="whitespace-nowrap text-sm font-semibold">{t("OperatingHours_Server_Title")}</h2>
        </div>
        <Button
          variant="outline"
          size="sm"
          disabled={isLoading} onClick={onLoad}
          className="shrink-0"
        >
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            {/* The arrow gives way to a turning one while the load runs. */}
            {isLoading ? (
              <RefreshCw size={13} className="animate-spin" aria-hidden="true" />
            ) : (
              <Download size={13} aria-hidden="true" />
            )}
            {t("OperatingHours_Server_LoadButton")}
          </span>
        </Button>
      </div>
      {/* One meta line: store name, ID, time zone, last change, and how the rows got here. The ID is plain text, not a
          read-only input: nothing here is editable (the store is picked in 매장·서버), so it stays out of the Tab order. */}
      <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
        <MetaLine>
          {[
            schedule?.storeName && <span key="name">{schedule.storeName}</span>,
            storeId ? (
              <span key="id">
                <span className="sr-only">{t("OperatingHours_Server_StoreId")}</span>
                <span title={t("OperatingHours_Server_StoreId")} className="font-mono">
                  {storeId}
                </span>
              </span>
            ) : (
              // The load failing for want of a store already says so.
              !(loadStatus === "error" && errorKey === "OperatingHours_Error_StoreNotSelected") && (
                <span key="id">{t("OperatingHours_Server_NoStore")}</span>
              )
            ),
            schedule?.timezone && <span key="tz">{schedule.timezone}</span>,
            modifiedAt && (
              <time key="modified" dateTime={modifiedAt} title={modifiedAt} className="whitespace-nowrap">
                {t("OperatingHours_Server_ModifiedAt", {
                  date: modifiedAtText(modifiedAt, i18n.language, schedule?.timezone ?? null),
                })}
              </time>
            ),
            isLoaded && savedText === null && isFromCache && (
              <span
                key="status"
                title={withBackendDetail(cacheText, serverStatusMessage)}
                className="whitespace-nowrap rounded bg-muted px-1.5 font-medium text-foreground"
              >
                {cacheText}
              </span>
            ),
            isLoaded && savedText !== null && (
              <span key="status" title={savedText} className="whitespace-nowrap rounded px-1.5 font-medium text-[var(--ops-match)] ring-1 ring-inset ring-[var(--ops-match)]">
                {savedText}
              </span>
            ),
            isLoaded && savedText === null && !isFromCache && (
              <span key="status" title={loadedText} className="whitespace-nowrap rounded px-1.5 ring-1 ring-inset ring-border">
                {loadedText}
              </span>
            ),
            loadStatus === "error" && (
              <span
                key="status"
                title={errorTitle}
                className="inline-flex items-center gap-1 font-medium"
                style={{ color: TONE.fault.text }}
              >
                <CircleX size={13} aria-hidden="true" className="shrink-0" style={{ color: TONE.fault.fill }} />
                {errorText}
              </span>
            ),
          ]}
        </MetaLine>
      </p>
      {loadStatus === "error" && (
        <TroubleshootLink
          link={
            errorKey === "OperatingHours_Error_StoreNotSelected"
              ? OPS_LINKS.storeNotSelected
              : OPS_LINKS.serverLoadFailed
          }
        />
      )}
    </div>
  );
}
