import {
  Fragment,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import { save } from "@tauri-apps/plugin-dialog";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { AlertTriangle, Info, Redo2, Undo2, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { TimeInput24 } from "@/components/ui/time-input";
import { trafficExportLog } from "@/ipc/diagnostics";
import { cn } from "@/lib/cn";
import { dayLabelKey } from "@/routes/operating-hours/dayMeta";
import { useDeviceDetailStore } from "@/stores/deviceDetailStore";
import { useToastStore } from "@/stores/toastStore";
import { EditorHeader, SaveBlockAlert } from "./FileEditorParts";
import {
  MT_SC_DAYS,
  analyzeMtSc,
  setMtScFlag,
  setMtScTime,
  summarizeMtSc,
  type MtScMessage,
  type MtScRow,
  type MtScSummaryGroup,
  type MtScTimeField,
} from "./mtSc";
import { commonPrefixLength, lineCount, lineIndexAt, toLf } from "./mtSt";
import { useEditHistory } from "./useEditHistory";

/** Every column is placed by arithmetic, so the textarea's box is pinned to these (as in `MtStEditor`). */
const LINE_PX = 20;
const PAD_PX = 12;

const FIELD_LABEL_KEYS: Record<MtScTimeField, string> = {
  open: "OperatingHours_Column_Open",
  close: "OperatingHours_Column_Close",
};

const BADGE = "shrink-0 rounded px-1.5 text-2xs font-semibold leading-4";

const notify = (message: string, variant: "success" | "error") =>
  useToastStore.getState().show(message, { variant });

/**
 * Editor for the device's stored schedule (`Setting/MT_SC.TXT`), built like `MtStEditor`: the raw text
 * stays the editing surface, with the day of each line in a gutter on its left and the line's reading
 * (`10:00 ~ 22:00 영업`, `휴무`, or what is wrong) on its right. The caret line's 오픈 / 마감 / 휴무 are
 * also editable in a strip below, which rewrites only that value on that line.
 *
 * It is a file editor, not a second 운영시간 screen: it never sends the schedule command, it only
 * saves the text through the same path as any file. With lines in error, 장치에 저장 asks first.
 */
export function MtScEditor({ deviceId }: { deviceId: number }) {
  const { t } = useTranslation();
  const idPrefix = useId();
  const content = useDeviceDetailStore((state) => state.fileContent);
  const path = useDeviceDetailStore((state) => state.selectedFile?.path ?? "");
  const setFileContent = useDeviceDetailStore((state) => state.setFileContent);
  const saveFile = useDeviceDetailStore((state) => state.saveFile);
  const history = useEditHistory(content, path, setFileContent);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const pendingCaretRef = useRef<number | null>(null);
  const [caretLine, setCaretLine] = useState(0);
  const [scrollTop, setScrollTop] = useState(0);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const analysis = useMemo(() => analyzeMtSc(content), [content]);
  const summary = useMemo(() => summarizeMtSc(analysis), [analysis]);
  const line = Math.min(caretLine, lineCount(content) - 1);
  const row = analysis.rows[line];
  const editable = Boolean(row?.editable) && line < MT_SC_DAYS && !analysis.isEmpty && !analysis.isNotSchedule;

  useLayoutEffect(() => {
    const textarea = textareaRef.current;
    const caret = pendingCaretRef.current;
    if (!textarea || caret === null) return;
    pendingCaretRef.current = null;
    textarea.setSelectionRange(caret, caret);
    const top = lineIndexAt(textarea.value, caret) * LINE_PX;
    if (top < textarea.scrollTop || top + LINE_PX + 2 * PAD_PX > textarea.scrollTop + textarea.clientHeight) {
      textarea.scrollTop = Math.max(0, top - PAD_PX);
    }
  }, [content]);

  const trackCaret = () => {
    const textarea = textareaRef.current;
    if (textarea) setCaretLine(lineIndexAt(textarea.value, textarea.selectionStart));
  };

  const placeCaretAtChange = (before: string, after: string) => {
    const lf = toLf(after);
    const at = commonPrefixLength(toLf(before), lf);
    pendingCaretRef.current = at;
    setCaretLine(lineIndexAt(lf, at));
  };

  const undo = () => {
    const before = content;
    const after = history.undo();
    if (after !== null) placeCaretAtChange(before, after);
  };
  const redo = () => {
    const before = content;
    const after = history.redo();
    if (after !== null) placeCaretAtChange(before, after);
  };

  const handleHistoryKeys = (event: KeyboardEvent) => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.nativeEvent.isComposing) return;
    const key = event.key.toLowerCase();
    if (key === "z" && !event.shiftKey) {
      event.preventDefault();
      undo();
    } else if (key === "y" || (key === "z" && event.shiftKey)) {
      event.preventDefault();
      redo();
    }
  };

  const saveToPc = async () => {
    let target: string | null;
    try {
      target = await save({
        defaultPath: "MT_SC.TXT",
        filters: [{ name: "Text", extensions: ["TXT", "txt"] }],
      });
    } catch {
      notify(t("DeviceDetail_MtSt_SaveToPcFailed"), "error");
      return;
    }
    if (target === null) return;
    try {
      await trafficExportLog(target, toLf(content).replace(/\n/g, "\r\n"));
      notify(t("DeviceDetail_MtSt_SavedToPc", { path: target }), "success");
    } catch {
      notify(t("DeviceDetail_MtSt_SaveToPcFailed"), "error");
    }
  };

  const loadFromPc = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      const text = toLf(await file.text());
      const before = content;
      history.commit(text, "load");
      placeCaretAtChange(before, text);
      notify(t("DeviceDetail_MtSt_LoadedFromPc", { name: file.name }), "success");
    } catch {
      notify(t("DeviceDetail_MtSt_LoadFromPcFailed"), "error");
    }
  };

  const copyAll = async () => {
    try {
      await writeText(toLf(content));
      notify(t("DeviceDetail_MtSt_CopiedAll"), "success");
    } catch {
      notify(t("DeviceDetail_MtSt_CopyAllFailed"), "error");
    }
  };

  const requestSave = () => {
    if (analysis.errorCount > 0 && !analysis.isNotSchedule) {
      setConfirmOpen(true);
    } else {
      void saveFile(deviceId);
    }
  };

  const messageText = (message: MtScMessage) =>
    t(message.key, {
      ...message.params,
      field: message.field ? t(FIELD_LABEL_KEYS[message.field]) : undefined,
      day: message.day ? t(dayLabelKey(message.day)) : undefined,
    });

  const daysText = (group: MtScSummaryGroup) =>
    group.from === group.to
      ? t(dayLabelKey(group.from))
      : `${t(dayLabelKey(group.from))}~${t(dayLabelKey(group.to))}`;

  const summaryText = (group: MtScSummaryGroup) => {
    const days = daysText(group);
    switch (group.kind) {
      case "open":
        return t("DeviceDetail_MtSc_Summary_Open", { days, open: group.open, close: group.close });
      case "closed":
        return t("DeviceDetail_MtSc_Summary_Closed", { days });
      case "missing":
        return t("DeviceDetail_MtSc_Summary_Missing", { days });
      default:
        return t("DeviceDetail_MtSc_Summary_Error", { days });
    }
  };

  const rowTop = (index: number) => PAD_PX + index * LINE_PX - scrollTop;
  const stripLabel =
    line < MT_SC_DAYS && row?.day
      ? t("DeviceDetail_MtSc_ValuesLabel", { line: line + 1, day: t(dayLabelKey(row.day)) })
      : t("DeviceDetail_MtSt_ValuesLabel", { line: line + 1 });
  const caretMessages = line < MT_SC_DAYS ? (row?.messages ?? []) : [];

  return (
    <div className="flex min-h-[400px] flex-col gap-3">
      <EditorHeader deviceId={deviceId} onSave={requestSave}>
        <Button variant="outline" size="sm" onClick={() => void saveToPc()}>
          {t("DeviceDetail_MtSt_SaveToPc")}
        </Button>
        <input
          ref={fileInputRef}
          type="file"
          accept=".txt,.TXT,text/plain"
          className="sr-only"
          tabIndex={-1}
          aria-label={t("DeviceDetail_MtSt_LoadFromPc")}
          onChange={(event) => void loadFromPc(event)}
        />
        <Button variant="outline" size="sm" onClick={() => fileInputRef.current?.click()}>
          {t("DeviceDetail_MtSt_LoadFromPc")}
        </Button>
        <Button variant="outline" size="sm" onClick={() => void copyAll()}>
          {t("DeviceDetail_MtSt_CopyAll")}
        </Button>
        <Button
          variant="outline"
          size="icon"
          aria-label={t("DeviceDetail_MtSt_Undo")}
          title={`${t("DeviceDetail_MtSt_Undo")} (Ctrl+Z)`}
          disabled={!history.canUndo}
          onClick={undo}
        >
          <Undo2 size={16} aria-hidden="true" />
        </Button>
        <Button
          variant="outline"
          size="icon"
          aria-label={t("DeviceDetail_MtSt_Redo")}
          title={`${t("DeviceDetail_MtSt_Redo")} (Ctrl+Y)`}
          disabled={!history.canRedo}
          onClick={redo}
        >
          <Redo2 size={16} aria-hidden="true" />
        </Button>
      </EditorHeader>

      <SaveBlockAlert />

      {/* The textarea's own ring would be clipped by `overflow-hidden`; the box draws ACC's ring (app.css) instead. */}
      <div className="flex min-h-[260px] flex-1 overflow-hidden rounded-md border border-input-border bg-background focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[hsl(var(--ring))]">
        <div aria-hidden="true" className="relative w-10 shrink-0 overflow-hidden border-r border-border bg-canvas">
          {analysis.rows.map((entry) => (
            <div
              key={entry.index}
              data-testid="mt-sc-gutter-row"
              className={cn(
                "absolute inset-x-0 text-center text-sm",
                entry.day ? "font-semibold" : "font-mono text-xs text-muted-foreground",
                entry.index === line && "text-primary",
              )}
              style={{ top: rowTop(entry.index), height: LINE_PX, lineHeight: `${LINE_PX}px` }}
            >
              {entry.day ? t(dayLabelKey(entry.day)) : entry.index + 1}
            </div>
          ))}
        </div>
        <div className="relative flex min-w-0 flex-1">
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
            <div
              data-testid="mt-sc-caret-line"
              data-line={line}
              className="absolute inset-x-0 bg-primary-subtle"
              style={{ top: rowTop(line), height: LINE_PX }}
            />
          </div>
          <textarea
            ref={textareaRef}
            aria-label={t("DeviceDetail_FileContent")}
            value={content}
            wrap="off"
            spellCheck={false}
            onChange={(event) => history.commit(event.target.value, "type")}
            onSelect={trackCaret}
            onClick={trackCaret}
            onKeyUp={trackCaret}
            onKeyDown={handleHistoryKeys}
            onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
            style={{ lineHeight: `${LINE_PX}px`, padding: PAD_PX }}
            className="relative w-2/5 min-w-[11rem] shrink-0 resize-none bg-transparent font-mono text-sm focus:outline-none focus-visible:outline-none focus-visible:shadow-none"
          />
          <ul
            aria-label={t("DeviceDetail_MtSc_InterpretationLabel")}
            className="relative min-w-0 flex-1 overflow-hidden border-l border-dashed border-border"
          >
            {analysis.rows.map((entry) => (
              <RowReading
                key={entry.index}
                row={entry}
                top={rowTop(entry.index)}
                messageText={messageText}
              />
            ))}
          </ul>
        </div>
      </div>

      <div
        role="group"
        aria-label={stripLabel}
        onKeyDown={handleHistoryKeys}
        className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border border-border p-3"
      >
        <p aria-hidden="true" className="w-full text-sm text-muted-foreground">
          {stripLabel}
        </p>
        <label htmlFor={`${idPrefix}-open`} className="text-sm">
          {t("OperatingHours_Column_Open")}
        </label>
        <TimeInput24
          id={`${idPrefix}-open`}
          required
          disabled={!editable}
          value={editable ? (row?.open ?? "") : ""}
          onChange={(value) => history.commit(setMtScTime(content, line, "open", value), `open:${line}`)}
          className="h-8! w-20 font-mono"
        />
        <label htmlFor={`${idPrefix}-close`} className="ml-2 text-sm">
          {t("OperatingHours_Column_Close")}
        </label>
        <TimeInput24
          id={`${idPrefix}-close`}
          required
          disabled={!editable}
          value={editable ? (row?.close ?? "") : ""}
          onChange={(value) => history.commit(setMtScTime(content, line, "close", value), `close:${line}`)}
          className="h-8! w-20 font-mono"
        />
        <label htmlFor={`${idPrefix}-closed`} className="ml-2 text-sm">
          {t("OperatingHours_Column_Closed")}
        </label>
        <Switch
          id={`${idPrefix}-closed`}
          checked={editable && row?.flag === "0"}
          disabled={!editable}
          onCheckedChange={(closed) => history.commit(setMtScFlag(content, line, closed), `flag:${line}`)}
        />
        <span className="ml-auto text-xs text-muted-foreground">{t("DeviceDetail_MtSc_FlagHint")}</span>
        {caretMessages.length > 0 && (
          <ul className="w-full space-y-0.5 text-xs">
            {caretMessages.map((message, index) => (
              <MessageLine key={index} message={message} text={messageText(message)} />
            ))}
          </ul>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        {summary.length > 0 && (
          <p data-testid="mt-sc-summary">
            <span className="mr-2 text-muted-foreground">{t("DeviceDetail_MtSc_SummaryLabel")}</span>
            {summary.map((group, index) => (
              <Fragment key={index}>
                {index > 0 && " · "}
                <span className={cn((group.kind === "error" || group.kind === "missing") && "text-[var(--conn-critical)]")}>
                  {summaryText(group)}
                </span>
              </Fragment>
            ))}
          </p>
        )}
        {analysis.errorCount > 0 && (
          <span className={cn(BADGE, "border border-[var(--conn-critical)] text-[var(--conn-critical)]")}>
            {t("DeviceDetail_MtSc_ErrorCount", { count: analysis.errorCount })}
          </span>
        )}
        {analysis.warningCount > 0 && (
          <span className={cn(BADGE, "bg-[var(--conn-caution-bg)] text-[var(--conn-caution-fg)]")}>
            {t("DeviceDetail_MtSc_WarningCount", { count: analysis.warningCount })}
          </span>
        )}
      </div>

      {analysis.fileMessages.length > 0 && (
        <ul className="space-y-0.5 text-sm">
          {analysis.fileMessages.map((message, index) => (
            <MessageLine key={index} message={message} text={messageText(message)} />
          ))}
        </ul>
      )}

      <p className="flex gap-2 rounded-md border border-border bg-canvas px-3 py-2 text-sm text-muted-foreground">
        <Info size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
        {t("DeviceDetail_MtSc_Note")}
      </p>

      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogHeader>
          <DialogTitle>{t("DeviceDetail_MtSc_SaveConfirm_Title")}</DialogTitle>
        </DialogHeader>
        <DialogBody>
          <p className="text-sm">{t("DeviceDetail_MtSc_SaveConfirm_Body", { count: analysis.errorCount })}</p>
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={() => setConfirmOpen(false)}>
            {t("DeviceDetail_MtSc_SaveConfirm_Cancel")}
          </Button>
          <Button
            onClick={() => {
              setConfirmOpen(false);
              void saveFile(deviceId);
            }}
          >
            {t("DeviceDetail_MtSc_SaveConfirm_OK")}
          </Button>
        </DialogFooter>
      </Dialog>
    </div>
  );
}

function MessageLine({ message, text }: { message: MtScMessage; text: string }) {
  const Icon = message.severity === "error" ? XCircle : message.severity === "warning" ? AlertTriangle : Info;
  return (
    <li
      className={cn(
        "flex gap-1.5",
        message.severity === "error" && "text-[var(--conn-critical)]",
        message.severity === "warning" && "text-[var(--conn-caution-fg)]",
        message.severity === "info" && "text-muted-foreground",
      )}
    >
      <Icon size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
      <span>{text}</span>
    </li>
  );
}

/** One line's reading in the right column, on the same 20 px row as its text. */
function RowReading({
  row,
  top,
  messageText,
}: {
  row: MtScRow;
  top: number;
  messageText: (message: MtScMessage) => string;
}) {
  const { t } = useTranslation();
  const errors = row.messages.filter((message) => message.severity === "error");
  const warnings = row.messages.filter((message) => message.severity === "warning");
  const title = row.messages.map(messageText).join("\n") || undefined;

  let body: ReactNode = null;
  if (row.kind === "open") {
    body = (
      <>
        <span className="font-mono tabular-nums">{`${row.open} ~ ${row.close}`}</span>
        <span className={cn(BADGE, "bg-[var(--conn-success-bg)] text-[var(--conn-success-fg)]")}>
          {t("DeviceDetail_MtSc_State_Open")}
        </span>
      </>
    );
  } else if (row.kind === "closed") {
    const zero = row.open === "00:00" && row.close === "00:00";
    body = (
      <>
        <span className={cn(BADGE, "bg-muted text-muted-foreground")}>{t("DeviceDetail_MtSc_State_Closed")}</span>
        {!zero && (
          <span className="text-muted-foreground">
            {t("DeviceDetail_MtSc_KeptTimes", { open: row.open, close: row.close })}
          </span>
        )}
      </>
    );
  } else if (row.kind === "error") {
    const first = errors[0];
    body = (
      <span className="flex min-w-0 items-center gap-1 text-[var(--conn-critical)]">
        <XCircle size={14} className="shrink-0" aria-hidden="true" />
        <span className="truncate">{first ? messageText(first) : null}</span>
      </span>
    );
  } else if (row.kind === "missing") {
    body = (
      <span className="flex items-center gap-1 text-[var(--conn-critical)]">
        <XCircle size={14} className="shrink-0" aria-hidden="true" />
        {t("DeviceDetail_MtSc_State_Missing")}
      </span>
    );
  } else if (row.kind === "unused") {
    body = <span className="text-muted-foreground">{t("DeviceDetail_MtSc_UnusedLine")}</span>;
  }

  return (
    <li
      data-kind={row.kind}
      title={title}
      className="absolute inset-x-0 flex items-center gap-2 overflow-hidden whitespace-nowrap px-3 text-sm"
      style={{ top, height: LINE_PX }}
    >
      {body}
      {(row.kind === "open" || row.kind === "closed") && warnings[0] && (
        <span className="flex min-w-0 items-center gap-1 text-xs text-[var(--conn-caution-fg)]">
          <AlertTriangle size={12} className="shrink-0" aria-hidden="true" />
          <span className="truncate">{messageText(warnings[0])}</span>
        </span>
      )}
    </li>
  );
}
