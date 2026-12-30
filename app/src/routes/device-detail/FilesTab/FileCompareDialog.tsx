import { useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle, Check, ChevronDown, ChevronUp, X } from "lucide-react";
import { InlineAlert } from "@/components/InlineAlert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { localeTag } from "@/i18n/languages";
import { deviceErrorDetail } from "@/ipc/backendErrors";
import { cn } from "@/lib/cn";
import { completedAtText } from "@/lib/format";
import type { SaveFileResult } from "@/stores/deviceDetail/types";
import { useSerialProgressStore } from "@/stores/serialProgressStore";
import { captureErrorsInline, type InlineError } from "@/stores/toastStore";
import { FileSaveProgress, type SaveExchangeIds } from "./FileSaveProgress";
import { DEVICE_FILE_MAX_BYTES, deviceByteLength, diffText, type DiffRow, type DiffSegment } from "./textDiff";

/** MT_SC.TXT's lines the device cannot read as a schedule: the dialog warns and marks them. */
export interface SaveWarning {
  count: number;
  /** 0-based line indices on the to-send side. */
  lines: readonly number[];
  /** Explanation under the title; defaults to the MT_SC operating-hours wording. */
  bodyKey?: string;
}

export interface FileCompareDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The device `onSend` writes to: the footer shows how far that save has got. */
  deviceId: number;
  /** The file name (not the path) for the title. */
  fileName: string;
  /** What the device holds — the last intact read or save. */
  original: string;
  /** What would be sent. */
  content: string;
  /** When `original` was read, for the device column's header. */
  readAt: number | null;
  /** The gutter label of line `index` (0-based); line numbers by default. */
  getLineLabel?: (index: number) => string;
  saveWarning?: SaveWarning | null;
  /** Performs the save. Only this dialog's send button calls it. */
  onSend: () => Promise<SaveFileResult>;
  /** The save succeeded; the dialog has asked to close. */
  onSent: () => void;
}

const BADGE = "inline-flex h-6 items-center rounded-full border px-2.5 text-xs font-semibold tabular-nums";
const NEUTRAL_BADGE = "border-border bg-muted text-muted-foreground";
const GUTTER = "h-6 w-14 select-none whitespace-nowrap border-border bg-canvas px-2 text-right align-top text-xs tabular-nums text-muted-foreground";
const CELL = "h-6 whitespace-pre-wrap px-3 align-top wrap-anywhere";
const REMOVED_BG = "bg-[var(--danger-subtle)]";
const ADDED_BG = "bg-[var(--conn-success-bg)]";
const REMOVED_MARK = "rounded-sm bg-[color-mix(in_srgb,var(--danger)_28%,transparent)] no-underline";
const ADDED_MARK = "rounded-sm bg-[color-mix(in_srgb,var(--conn-success-fg)_28%,transparent)] no-underline";
const HATCH = {
  backgroundImage:
    "repeating-linear-gradient(135deg, transparent 0 6px, color-mix(in srgb, hsl(var(--muted-foreground)) 14%, transparent) 6px 12px)",
};

const latestExchangeId = () => useSerialProgressStore.getState().exchange?.id ?? 0;

/** Spaces as `·` and tabs as `→`, so a whitespace change can be seen. */
const visibleWhitespace = (text: string) => text.replace(/ /g, "·").replace(/\t/g, "→");

/**
 * 장치에 저장's confirmation: the device's copy and what would be sent side by side (VS Code /
 * WinMerge style), changed lines tinted on both sides and the changed words marked inside them.
 * Only its send button writes to the device; Cancel / × / Esc / the backdrop close it unsent.
 *
 * Focus opens on the title (or 닫기 when nothing changed), so a stray Enter cannot send. While a
 * send runs every way out is locked; a failure stays here as an inline alert (the toast that
 * `ipc/invoke.ts` raises goes silent into the strip, `captureErrorsInline`). The footer repeats the
 * sidebar's progress row for that send (`FileSaveProgress`), which this dialog covers.
 */
export function FileCompareDialog({
  open,
  onOpenChange,
  deviceId,
  fileName,
  original,
  content,
  readAt,
  getLineLabel = (index) => String(index + 1),
  saveWarning,
  onSend,
  onSent,
}: FileCompareDialogProps) {
  const { t, i18n } = useTranslation();
  const titleRef = useRef<HTMLHeadingElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const tableRef = useRef<HTMLTableElement>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<InlineError | null>(null);
  const [saveIds, setSaveIds] = useState<SaveExchangeIds | null>(null);
  const [activeChange, setActiveChange] = useState(0);

  const diff = useMemo(() => diffText(original, content), [original, content]);
  const bytes = useMemo(() => deviceByteLength(content), [content]);
  const tooLarge = bytes > DEVICE_FILE_MAX_BYTES;
  const errorLines = useMemo(() => new Set(saveWarning?.lines ?? []), [saveWarning]);
  const hasWarning = (saveWarning?.count ?? 0) > 0;
  const total = diff.changeRows.length;

  const requestClose = (next: boolean) => {
    if (next || sending) return;
    setError(null);
    setSaveIds(null);
    setActiveChange(0);
    onOpenChange(false);
  };

  const send = async () => {
    if (sending || tooLarge) return;
    const after = latestExchangeId();
    setSending(true);
    setSaveIds({ after, upTo: Infinity });
    setError(null);
    // The toast raised meanwhile stays silent; the result's own message is what the alert shows.
    const result = await captureErrorsInline(() => {}, onSend);
    setSending(false);
    if (result.ok) {
      setSaveIds(null);
      setActiveChange(0);
      onSent();
      return;
    }
    setSaveIds({ after, upTo: latestExchangeId() });
    const message = result.message ?? { key: "DeviceDetail_Files_SaveFailed" };
    setError({
      message: t(message.key, message.params),
      ...(message.detail ? { detail: deviceErrorDetail(message.detail) } : {}),
    });
  };

  const goTo = (index: number) => {
    const next = (index + total) % total;
    setActiveChange(next);
    const row = tableRef.current?.querySelector<HTMLElement>(`[data-change-index="${next}"]`);
    row?.scrollIntoView?.({ block: "nearest" });
  };

  const sendLabel = sending
    ? t("FileCompare_Sending")
    : diff.identical
      ? t("FileCompare_SendAgain")
      : hasWarning
        ? t("FileCompare_SendWithErrors")
        : t("FileCompare_Send");
  const formatNumber = (value: number) => new Intl.NumberFormat(localeTag(i18n.language)).format(value);

  const badges: ReactNode[] = [
    <span
      key="modified"
      className={cn(BADGE, diff.modified > 0 ? "border-[var(--ops-diff)] bg-[var(--conn-caution-bg)] text-[var(--conn-caution-fg)]" : NEUTRAL_BADGE)}
    >
      <span aria-hidden="true">{t("FileCompare_Badge_Modified", { count: diff.modified })}</span>
      <span className="sr-only">{t("FileCompare_Badge_ModifiedLabel", { count: diff.modified })}</span>
    </span>,
    <span
      key="added"
      className={cn(BADGE, diff.added > 0 ? "border-[var(--conn-success-fg)] bg-[var(--conn-success-bg)] text-[var(--conn-success-fg)]" : NEUTRAL_BADGE)}
    >
      <span aria-hidden="true">{t("FileCompare_Badge_Added", { count: diff.added })}</span>
      <span className="sr-only">{t("FileCompare_Badge_AddedLabel", { count: diff.added })}</span>
    </span>,
    <span
      key="removed"
      className={cn(BADGE, diff.removed > 0 ? "border-[color:var(--danger)] bg-[var(--danger-subtle)] text-[color:var(--danger)]" : NEUTRAL_BADGE)}
    >
      <span aria-hidden="true">{t("FileCompare_Badge_Removed", { count: diff.removed })}</span>
      <span className="sr-only">{t("FileCompare_Badge_RemovedLabel", { count: diff.removed })}</span>
    </span>,
  ];
  if (diff.whitespaceOnly > 0) {
    badges.push(
      <span key="ws" className={cn(BADGE, "border-[var(--ops-diff)] bg-[var(--conn-caution-bg)] text-[var(--conn-caution-fg)]")}>
        {t("FileCompare_WhitespaceOnlyCount", { count: diff.whitespaceOnly })}
      </span>,
    );
  }
  if (diff.finalNewline) {
    badges.push(
      <span key="eol" className={cn(BADGE, NEUTRAL_BADGE, "text-foreground")}>
        {t(diff.finalNewline === "added" ? "FileCompare_FinalNewlineAdded" : "FileCompare_FinalNewlineRemoved")}
      </span>,
    );
  }
  if (diff.bom) {
    badges.push(
      <span key="bom" className={cn(BADGE, NEUTRAL_BADGE, "text-foreground")}>
        {t(diff.bom === "added" ? "FileCompare_BomAdded" : "FileCompare_BomRemoved")}
      </span>,
    );
  }

  return (
    <Dialog
      open={open}
      onOpenChange={requestClose}
      size="xl"
      initialFocusRef={diff.identical ? closeRef : titleRef}
    >
      <DialogHeader className="space-y-3">
        <div className="flex items-start gap-2 pr-1">
          <div className="min-w-0 flex-1 space-y-1">
            <DialogTitle ref={titleRef} tabIndex={-1} className="wrap-anywhere text-lg">
              {t("FileCompare_Title", { name: fileName })}
            </DialogTitle>
            <DialogDescription>{t("FileCompare_Description")}</DialogDescription>
          </div>
          <Button
            variant="ghost"
            size="icon"
            aria-label={t("FileCompare_Close")}
            disabled={sending}
            onClick={() => requestClose(false)}
          >
            <X aria-hidden="true" className="h-4 w-4" />
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-2" data-testid="file-compare-summary">
          {badges}
          {total > 0 && (
            <div className="ml-auto flex items-center gap-1.5">
              <span className="text-sm tabular-nums text-muted-foreground" aria-live="polite">
                {t("FileCompare_ChangePosition", { index: activeChange + 1, total })}
              </span>
              <Button variant="outline" size="icon" aria-label={t("FileCompare_PreviousChange")} onClick={() => goTo(activeChange - 1)}>
                <ChevronUp aria-hidden="true" className="h-4 w-4" />
              </Button>
              <Button variant="outline" size="icon" aria-label={t("FileCompare_NextChange")} onClick={() => goTo(activeChange + 1)}>
                <ChevronDown aria-hidden="true" className="h-4 w-4" />
              </Button>
            </div>
          )}
        </div>
        {hasWarning && saveWarning && (
          <p
            role="note"
            data-testid="file-compare-error-banner"
            className="flex gap-2 rounded-md border border-[var(--callout-caution-border)] bg-[var(--conn-caution-bg)] px-3 py-2 text-sm"
          >
            <AlertTriangle size={16} className="mt-0.5 shrink-0 text-[var(--conn-caution-fg)]" aria-hidden="true" />
            <span>
              <strong className="font-semibold text-[var(--conn-caution-fg)]">
                {t("FileCompare_ErrorBannerTitle", { count: saveWarning.count })}
              </strong>{" "}
              {t(saveWarning.bodyKey ?? "FileCompare_ErrorBannerBody")}
            </span>
          </p>
        )}
        {tooLarge && (
          <p
            role="alert"
            className="flex gap-2 rounded-md border border-l-4 border-border border-l-[color:var(--danger)] bg-[var(--danger-subtle)] px-3 py-2 text-sm"
          >
            <AlertTriangle size={16} className="mt-0.5 shrink-0 text-[color:var(--danger)]" aria-hidden="true" />
            {t("FileCompare_TooLarge", { bytes: formatNumber(bytes), max: formatNumber(DEVICE_FILE_MAX_BYTES) })}
          </p>
        )}
      </DialogHeader>

      <DialogBody aria-busy={sending || undefined} className="flex flex-col">
        {diff.identical ? (
          <div className="flex min-h-48 flex-col items-center justify-center gap-3 rounded-md border border-dashed border-border bg-canvas p-8 text-center">
            <span className="flex size-12 items-center justify-center rounded-full bg-[var(--conn-success-bg)] text-[var(--conn-success-fg)]">
              <Check size={24} strokeWidth={2.75} aria-hidden="true" />
            </span>
            <p className="text-sm">
              <span className="block font-semibold">{t("FileCompare_NoChangeTitle")}</span>
              <span className="block text-muted-foreground">{t("FileCompare_NoChangeBody")}</span>
            </p>
          </div>
        ) : (
          <table ref={tableRef} className="w-full table-fixed border-separate border-spacing-0 rounded-md border border-border font-mono text-sm leading-6">
            <colgroup>
              <col className="w-14" />
              <col />
              <col className="w-14" />
              <col />
            </colgroup>
            <thead className="font-sans">
              <tr>
                <th scope="col" className="sticky top-0 z-10 border-b border-border bg-canvas">
                  <span className="sr-only">{t("FileCompare_DeviceColumn")}</span>
                </th>
                <th scope="col" className="sticky top-0 z-10 border-b border-border bg-canvas px-3 py-2 text-left font-semibold">
                  {t("FileCompare_DeviceColumn")}
                  {readAt !== null && (
                    <span className="ml-2 text-xs font-normal text-muted-foreground">
                      {t("FileCompare_ReadAt", { time: completedAtText(readAt, i18n.language) })}
                    </span>
                  )}
                </th>
                <th scope="col" className="sticky top-0 z-10 border-b border-l border-border bg-canvas">
                  <span className="sr-only">{t("FileCompare_SendColumn")}</span>
                </th>
                <th scope="col" className="sticky top-0 z-10 border-b border-border bg-canvas px-3 py-2 text-left font-semibold">
                  {t("FileCompare_SendColumn")}
                </th>
              </tr>
            </thead>
            <tbody>
              {diff.rows.map((row, index) => {
                const changeIndex = row.kind === "same" ? -1 : diff.changeRows.indexOf(index);
                return (
                  <CompareRow
                    key={index}
                    row={row}
                    changeIndex={changeIndex}
                    active={changeIndex >= 0 && changeIndex === activeChange}
                    getLineLabel={getLineLabel}
                    errorLines={errorLines}
                  />
                );
              })}
            </tbody>
          </table>
        )}
      </DialogBody>

      {error && (
        <div className="mt-3 shrink-0">
          <InlineAlert error={error} onDismiss={() => setError(null)} />
        </div>
      )}

      <DialogFooter>
        {saveIds && <FileSaveProgress deviceId={deviceId} ids={saveIds} />}
        {diff.identical ? (
          <>
            <Button variant="outline" onClick={() => void send()} pending={sending} icon={sending ? null : undefined} disabled={tooLarge}>
              {sendLabel}
            </Button>
            <Button ref={closeRef} onClick={() => requestClose(false)} disabled={sending}>
              {t("FileCompare_Close")}
            </Button>
          </>
        ) : (
          <>
            <Button variant="outline" onClick={() => requestClose(false)} disabled={sending}>
              {t("FileCompare_Cancel")}
            </Button>
            <Button
              variant={hasWarning ? "danger" : "default"}
              onClick={() => void send()}
              pending={sending}
              icon={sending ? null : undefined}
              disabled={tooLarge}
            >
              {sendLabel}
            </Button>
          </>
        )}
      </DialogFooter>
    </Dialog>
  );
}

function Segments({ segments, removed, whitespaceOnly }: { segments: DiffSegment[]; removed: boolean; whitespaceOnly: boolean }) {
  return segments.map((segment, index) => {
    if (!segment.changed) return <span key={index}>{segment.text}</span>;
    const text = whitespaceOnly || segment.text.trim() === "" ? visibleWhitespace(segment.text) : segment.text;
    return removed ? (
      <del key={index} className={REMOVED_MARK}>
        {text}
      </del>
    ) : (
      <ins key={index} className={ADDED_MARK}>
        {text}
      </ins>
    );
  });
}

function Gutter({
  line,
  glyph,
  getLineLabel,
  errorLines,
  side,
  className,
}: {
  line: number | null;
  glyph: "~" | "+" | "−" | null;
  getLineLabel: (index: number) => string;
  errorLines: ReadonlySet<number>;
  side: "left" | "right";
  className?: string;
}) {
  const { t } = useTranslation();
  if (line === null) return <td className={cn(GUTTER, side === "right" && "border-l", className)} />;
  const isError = errorLines.has(line);
  return (
    <td className={cn(GUTTER, side === "right" && "border-l", className)} data-testid={`gutter-${side}`}>
      <span className="font-sans text-foreground">{getLineLabel(line)}</span>
      {isError ? (
        <span className="ml-1 font-sans font-bold text-[var(--conn-critical)]" title={t("FileCompare_ErrorLine")} data-error-mark="">
          ✕
        </span>
      ) : glyph ? (
        <span
          className={cn(
            "ml-1 font-bold",
            glyph === "~" && "text-[var(--conn-caution-fg)]",
            glyph === "+" && "text-[var(--conn-success-fg)]",
            glyph === "−" && "text-[color:var(--danger)]",
          )}
          aria-hidden="true"
        >
          {glyph}
        </span>
      ) : null}
    </td>
  );
}

function CompareRow({
  row,
  changeIndex,
  active,
  getLineLabel,
  errorLines,
}: {
  row: DiffRow;
  changeIndex: number;
  active: boolean;
  getLineLabel: (index: number) => string;
  errorLines: ReadonlySet<number>;
}) {
  const { t } = useTranslation();
  // An unchanged line is the same line on both sides: its ✕ shows on the left too.
  const leftErrors = new Set(row.kind === "same" && errorLines.has(row.right) ? [row.left] : []);
  const gutter = (line: number | null, glyph: "~" | "+" | "−" | null, side: "left" | "right") => (
    <Gutter line={line} glyph={glyph} getLineLabel={getLineLabel} errorLines={side === "right" ? errorLines : leftErrors} side={side} />
  );

  const rowProps = {
    "data-kind": row.kind,
    ...(changeIndex >= 0 ? { "data-change-index": changeIndex } : {}),
    className: cn(active && "outline-2 -outline-offset-2 outline-[hsl(var(--ring))]"),
  };

  switch (row.kind) {
    case "same":
      return (
        <tr {...rowProps}>
          {gutter(row.left, null, "left")}
          <td className={CELL}>{row.text}</td>
          {gutter(row.right, null, "right")}
          <td className={CELL}>{row.text}</td>
        </tr>
      );
    case "modified":
      return (
        <tr {...rowProps}>
          {gutter(row.left, "~", "left")}
          <td className={cn(CELL, REMOVED_BG)}>
            <Segments segments={row.leftSegments} removed whitespaceOnly={row.whitespaceOnly} />
          </td>
          {gutter(row.right, "~", "right")}
          <td className={cn(CELL, ADDED_BG)}>
            <Segments segments={row.rightSegments} removed={false} whitespaceOnly={row.whitespaceOnly} />
            {row.whitespaceOnly && (
              <span className="ml-2 inline-flex h-5 items-center rounded-full border border-border bg-background px-2 align-middle font-sans text-2xs font-semibold">
                {t("FileCompare_WhitespaceOnly")}
              </span>
            )}
          </td>
        </tr>
      );
    case "removed":
      return (
        <tr {...rowProps}>
          {gutter(row.left, "−", "left")}
          <td className={cn(CELL, REMOVED_BG)}>
            <del className="no-underline">{row.text}</del>
          </td>
          {gutter(null, null, "right")}
          <td className={CELL} style={HATCH} data-empty="" />
        </tr>
      );
    case "added":
      return (
        <tr {...rowProps}>
          {gutter(null, null, "left")}
          <td className={CELL} style={HATCH} data-empty="" />
          {gutter(row.right, "+", "right")}
          <td className={cn(CELL, ADDED_BG)}>
            <ins className="no-underline">{row.text}</ins>
          </td>
        </tr>
      );
  }
}
