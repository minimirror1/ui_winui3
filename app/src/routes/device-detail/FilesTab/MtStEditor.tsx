import { useId, useLayoutEffect, useRef, useState, type ChangeEvent, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { save } from "@tauri-apps/plugin-dialog";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { Info, Redo2, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { trafficExportLog } from "@/ipc/diagnostics";
import { cn } from "@/lib/cn";
import { useDeviceDetailStore } from "@/stores/deviceDetailStore";
import { useToastStore } from "@/stores/toastStore";
import { EditorHeader, SaveBlockAlert } from "./FileEditorParts";
import {
  ANGLE_FIELD,
  MT_ST_FIELD_COUNT,
  angleHint,
  commonPrefixLength,
  isDxl2Mode3,
  isFieldUnused,
  lineCount,
  lineIndexAt,
  lineText,
  replaceField,
  splitFields,
  toLf,
} from "./mtSt";
import { useEditHistory } from "./useEditHistory";

const FIELD_LABEL_KEYS = [
  "DeviceDetail_MtSt_Field_Board",
  "DeviceDetail_MtSt_Field_Id",
  "DeviceDetail_MtSt_Field_Direction",
  "DeviceDetail_MtSt_Field_Angle",
  "DeviceDetail_MtSt_Field_InitialAdc",
  "DeviceDetail_MtSt_Field_Mode",
  "DeviceDetail_MtSt_Field_Min",
  "DeviceDetail_MtSt_Field_RefPosition",
  "DeviceDetail_MtSt_Field_Max",
  "DeviceDetail_MtSt_Field_InitOrder",
] as const;

/** The highlight bar is placed by arithmetic, so the textarea's box is pinned to these. */
const LINE_PX = 20;
const PAD_PX = 12;

const notify = (message: string, variant: "success" | "error") =>
  useToastStore.getState().show(message, { variant });

/**
 * Editor for the motor settings file (`Setting/MT_ST.TXT`): the plain text box, with the line
 * holding the caret highlighted and split into labelled value fields below it, PC save/load,
 * copy-all, and one undo history shared by typing, field edits and loads.
 *
 * The text box does not wrap (`wrap="off"`), so line N is always visual row N and the highlight
 * bar behind the transparent textarea is just `N × line height − scrollTop`.
 */
export function MtStEditor({ deviceId }: { deviceId: number }) {
  const { t } = useTranslation();
  const idPrefix = useId();
  const content = useDeviceDetailStore((state) => state.fileContent);
  const path = useDeviceDetailStore((state) => state.selectedFile?.path ?? "");
  const setFileContent = useDeviceDetailStore((state) => state.setFileContent);
  const history = useEditHistory(content, path, setFileContent);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  /** Where to put the textarea caret once a programmatic change has rendered. */
  const pendingCaretRef = useRef<number | null>(null);
  const [caretLine, setCaretLine] = useState(0);
  const [scrollTop, setScrollTop] = useState(0);

  const line = Math.min(caretLine, lineCount(content) - 1);
  const fields = splitFields(lineText(content, line));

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

  /** Undo/redo/load: put the caret where the text changed. Field edits stay on their line anyway. */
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

  const editField = (field: number, value: string) => {
    history.commit(replaceField(content, line, field, value), `field:${line}:${field}`);
  };

  const saveToPc = async () => {
    let target: string | null;
    try {
      target = await save({
        defaultPath: "MT_ST.TXT",
        filters: [{ name: "Text", extensions: ["TXT", "txt"] }],
      });
    } catch {
      notify(t("DeviceDetail_MtSt_SaveToPcFailed"), "error");
      return;
    }
    if (target === null) return;
    try {
      // The device's own line endings: this is the file a device would hold.
      await trafficExportLog(target, toLf(content).replace(/\n/g, "\r\n"));
      notify(t("DeviceDetail_MtSt_SavedToPc", { path: target }), "success");
    } catch {
      notify(t("DeviceDetail_MtSt_SaveToPcFailed"), "error");
    }
  };

  const loadFromPc = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // Cleared so picking the same file again still fires `change`.
    event.target.value = "";
    if (!file) return;
    try {
      // LF like the textarea shows it; the backend writes CRLF on Save to the device.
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

  const shownCount = fields.length === 0 ? MT_ST_FIELD_COUNT : fields.length;

  return (
    <div className="flex min-h-[400px] flex-col gap-3">
      <EditorHeader deviceId={deviceId}>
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

      <div className="relative flex min-h-[260px] flex-1 rounded-md bg-background">
        <div aria-hidden="true" className="pointer-events-none absolute inset-px overflow-hidden rounded-md">
          <div
            data-testid="mt-st-caret-line"
            data-line={line}
            className="absolute inset-x-0 bg-primary-subtle"
            style={{ top: PAD_PX + line * LINE_PX - scrollTop, height: LINE_PX }}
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
          className="relative flex-1 resize-none rounded-md border border-input-border bg-transparent font-mono text-sm"
        />
      </div>

      <div
        role="group"
        aria-label={t("DeviceDetail_MtSt_ValuesLabel", { line: line + 1 })}
        className="flex flex-wrap gap-x-1.5 gap-y-2 rounded-md border border-border p-2"
      >
        {Array.from({ length: shownCount }, (_, field) => {
          const value = fields[field] ?? "";
          const id = `${idPrefix}-field-${field}`;
          const unused = isFieldUnused(fields, field);
          const hint = field === ANGLE_FIELD ? angleHint(value) : null;
          const labelKey = FIELD_LABEL_KEYS[field];
          const label = labelKey ? t(labelKey) : t("DeviceDetail_MtSt_Field_Extra", { n: field + 1 });
          return (
            // One row: every field grows from zero and is held at its unwrapped label's width (flex
            // `min-width: auto`); `size={1}` keeps the input from setting a wider floor.
            <div key={field} className="flex flex-1 flex-col gap-0.5">
              <Input
                id={id}
                value={value}
                size={1}
                disabled={fields.length === 0 || unused}
                title={unused ? t("DeviceDetail_MtSt_FieldUnusedDxl2") : undefined}
                spellCheck={false}
                onChange={(event) => editField(field, event.target.value)}
                onKeyDown={handleHistoryKeys}
                className="h-8! w-full px-1.5! font-mono"
              />
              <label
                htmlFor={id}
                className={cn(
                  "text-2xs whitespace-nowrap",
                  unused ? "text-muted-foreground/80" : "text-muted-foreground",
                )}
              >
                {label}
                {hint && <span className="ml-1 font-mono">{hint}</span>}
              </label>
            </div>
          );
        })}
      </div>

      {isDxl2Mode3(fields) && (
        <p className="flex gap-2 text-sm text-muted-foreground">
          <Info size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
          {t("DeviceDetail_MtSt_Dxl2Mode3Note")}
        </p>
      )}
    </div>
  );
}
