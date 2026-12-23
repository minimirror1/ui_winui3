import { useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle, Check, Info, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/cn";
import { useDeviceDetailStore } from "@/stores/deviceDetailStore";
import { FileEditorFrame } from "./FileEditorParts";
import {
  MT_ST_FIELD_COUNT,
  commonPrefixLength,
  lineCount,
  lineIndexAt,
  lineText,
  replaceField,
  splitFields,
  toLf,
} from "./mtSt";
import { dxl2Preview, type Dxl2Mode, type Dxl2Warning } from "./mtStDxl2";
import { fieldHint, fieldSpec, mtStType, stepValue, unusedReasonKey } from "./mtStSpec";
import { checkLine, invalidLines, type MtStIssue } from "./mtStValidate";
import { useFileTools } from "./useFileTools";

const MODE_KEYS: Record<Dxl2Mode, string> = {
  "1": "DeviceDetail_MtSt_Dxl2_Mode1",
  "2": "DeviceDetail_MtSt_Dxl2_Mode2",
  "3": "DeviceDetail_MtSt_Dxl2_Mode3",
  "4": "DeviceDetail_MtSt_Dxl2_Mode4",
};

const WARNING_KEYS: Record<Dxl2Warning, string> = {
  clamped: "DeviceDetail_MtSt_Dxl2_Clamped",
  refOutside: "DeviceDetail_MtSt_Dxl2_RefOutside",
  zeroAngle: "DeviceDetail_MtSt_Dxl2_ZeroAngle",
};

/** Messages listed under the fields before the rest are only counted. */
const SHOWN_ISSUES = 2;

const INVALID_BORDER = "border-[color:var(--conn-critical)]";

/** The highlight bar is placed by arithmetic, so the textarea's box is pinned to these. */
const LINE_PX = 20;
const PAD_PX = 12;

/**
 * Editor for the motor settings file (`Setting/MT_ST.TXT`): the plain text box, with the line
 * holding the caret highlighted and split into labelled value fields below it. The fields follow
 * the line's board type and mode, and their format is checked as you type (never blocking a save).
 * The undo history (shared by typing, field edits and loads) and the PC / clipboard tools come from
 * `useFileTools`.
 *
 * The text box does not wrap (`wrap="off"`), so line N is always visual row N and the highlight
 * bar behind the transparent textarea is just `N × line height − scrollTop`.
 */
export function MtStEditor({ deviceId }: { deviceId: number }) {
  const { t } = useTranslation();
  const idPrefix = useId();
  const content = useDeviceDetailStore((state) => state.fileContent);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  /** Where to put the textarea caret once a programmatic change has rendered. */
  const pendingCaretRef = useRef<number | null>(null);
  const [caretLine, setCaretLine] = useState(0);
  const [scrollTop, setScrollTop] = useState(0);

  const line = Math.min(caretLine, lineCount(content) - 1);
  const currentLine = lineText(content, line);
  const fields = splitFields(currentLine);
  const type = mtStType(fields);
  const issues = checkLine(currentLine);
  const invalidFields = new Set(issues?.flatMap((issue) => issue.fields));
  const errorLines = useMemo(() => invalidLines(content), [content]);
  const saveWarning = useMemo(
    () => (errorLines.length > 0
        ? { count: errorLines.length, lines: errorLines, bodyKey: "FileCompare_ErrorBannerBodyMtSt" }
        : null),
    [errorLines],
  );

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
  const tools = useFileTools({ onReplace: placeCaretAtChange });

  const editField = (field: number, value: string) => {
    tools.commit(replaceField(content, line, field, value), `field:${line}:${field}`);
  };

  const stepField = (event: KeyboardEvent, field: number, value: string, max: number) => {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const delta = (event.key === "ArrowUp" ? 1 : -1) * (event.shiftKey ? 10 : 1);
    const next = stepValue(value, delta, max);
    if (next === null) return;
    event.preventDefault();
    editField(field, next);
  };

  const shownCount = fields.length === 0 ? MT_ST_FIELD_COUNT : fields.length;

  return (
    <FileEditorFrame deviceId={deviceId} tools={tools} saveWarning={saveWarning}>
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
          onChange={(event) => tools.commit(event.target.value, "type")}
          onSelect={trackCaret}
          onClick={trackCaret}
          onKeyUp={trackCaret}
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
          const spec = fieldSpec(fields, field);
          const label = t(spec.labelKey, { n: field + 1 });
          const unusedKey = unusedReasonKey(fields, field);
          const tooltipKey = unusedKey ?? spec.tooltipKey;
          const hint = fieldHint(fields, field);
          const disabled = fields.length === 0 || unusedKey !== null;
          const invalid = invalidFields.has(field);
          return (
            // One row: every field grows from zero and is held at its unwrapped label's width (flex
            // `min-width: auto`); `size={1}` keeps the input from setting a wider floor. The tooltip sits
            // here because a disabled input takes no pointer events.
            <div
              key={field}
              data-field={field}
              title={tooltipKey ? t(tooltipKey) : undefined}
              className="flex flex-1 flex-col gap-0.5"
            >
              {spec.options ? (
                <ChoiceToggle
                  label={label}
                  options={spec.options}
                  value={value}
                  disabled={disabled}
                  invalid={invalid}
                  onChange={(option) =>
                    tools.commit(replaceField(content, line, field, option), `choice:${line}:${field}:${option}`)
                  }
                />
              ) : (
                <Input
                  id={id}
                  value={value}
                  size={1}
                  disabled={disabled}
                  aria-invalid={invalid || undefined}
                  aria-describedby={hint ? `${id}-hint` : undefined}
                  inputMode={spec.kind === "number" ? "numeric" : undefined}
                  spellCheck={false}
                  onChange={(event) => editField(field, event.target.value)}
                  onKeyDown={
                    spec.max === undefined ? undefined : (event) => stepField(event, field, value, spec.max ?? 0)
                  }
                  className={cn("h-8! w-full px-1.5! font-mono", invalid && INVALID_BORDER)}
                />
              )}
              <div
                className={cn(
                  "flex gap-1 text-2xs whitespace-nowrap",
                  unusedKey ? "text-muted-foreground/80" : "text-muted-foreground",
                )}
              >
                {spec.options ? <span aria-hidden="true">{label}</span> : <label htmlFor={id}>{label}</label>}
                {hint && (
                  <span id={`${id}-hint`} className="font-mono">
                    {hint}
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {type === "RC" && (
        <p className="flex gap-2 text-sm text-muted-foreground">
          <Info size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
          {t("DeviceDetail_MtSt_RcNote")}
        </p>
      )}

      {(issues || errorLines.length > 0) && (
        <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 text-xs">
          {issues && <LineCheck issues={issues} fieldCount={fields.length} />}
          {errorLines.length > 0 && (
            <p data-testid="mt-st-file-check" className="ml-auto flex gap-1.5 text-[var(--conn-caution-fg)]">
              <AlertTriangle size={14} className="shrink-0" aria-hidden="true" />
              {t("DeviceDetail_MtSt_FileErrors", { count: errorLines.length })}
            </p>
          )}
        </div>
      )}

      {type === "DXL2" && <Dxl2Strip fields={fields} />}
    </FileEditorFrame>
  );
}

/** A field with a fixed set of values, as a compact segmented control. No button is pressed for any other value. */
function ChoiceToggle({
  label,
  options,
  value,
  disabled,
  invalid,
  onChange,
}: {
  label: string;
  options: readonly string[];
  value: string;
  disabled: boolean;
  invalid: boolean;
  onChange: (option: string) => void;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      data-invalid={invalid || undefined}
      className={cn(
        "flex h-8 gap-0.5 rounded-md border border-input-border p-0.5",
        disabled && "bg-muted",
        invalid && INVALID_BORDER,
      )}
    >
      {options.map((option) => (
        <Button
          key={option}
          size="xs"
          variant={value === option ? "default" : "ghost"}
          aria-pressed={value === option}
          disabled={disabled}
          onClick={() => onChange(option)}
          // A disabled field still shows which value it holds.
          className={cn("min-w-6 flex-1 px-1 font-mono", value === option && "font-semibold disabled:bg-background")}
        >
          {option}
        </Button>
      ))}
    </div>
  );
}

/** The caret line's verdict: its first problems, or that its format is right. */
function LineCheck({ issues, fieldCount }: { issues: MtStIssue[]; fieldCount: number }) {
  const { t } = useTranslation();
  const failed = issues.length > 0;
  const Icon = failed ? XCircle : Check;
  return (
    <p
      data-testid="mt-st-line-check"
      className={cn("flex gap-1.5", failed ? "text-[var(--conn-critical)]" : "text-muted-foreground")}
    >
      <Icon size={14} className="shrink-0" aria-hidden="true" />
      <span className="flex flex-wrap gap-x-2">
        {!failed && t("DeviceDetail_MtSt_Check_Ok", { count: fieldCount })}
        {issues.slice(0, SHOWN_ISSUES).map((issue, index) => (
          <span key={index}>
            {t(issue.key, {
              ...issue.params,
              field: issue.labelKey ? t(issue.labelKey, { ...issue.params }) : undefined,
            })}
          </span>
        ))}
        {issues.length > SHOWN_ISSUES && (
          <span>{t("DeviceDetail_MtSt_Check_More", { count: issues.length - SHOWN_ISSUES })}</span>
        )}
      </span>
    </p>
  );
}

function Dxl2Strip({ fields }: { fields: readonly string[] }) {
  const { t } = useTranslation();
  const preview = dxl2Preview(fields);
  const initial = (fields[4] ?? "").trim() || "—";
  const points = [
    [t("DeviceDetail_MtSt_Dxl2_Command", { value: 0 }), preview.command0],
    [t("DeviceDetail_MtSt_Dxl2_Command", { value: 2048 }), preview.command2048],
    [t("DeviceDetail_MtSt_Dxl2_Command", { value: 4095 }), preview.command4095],
    [t("DeviceDetail_MtSt_Dxl2_Initial", { value: initial }), preview.initial],
  ] as const;

  return (
    <div
      role="group"
      aria-label={t("DeviceDetail_MtSt_Dxl2_Label")}
      className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-border bg-canvas px-3 py-2 text-xs"
    >
      <p className="w-full text-muted-foreground">
        {t(preview.mode ? MODE_KEYS[preview.mode] : "DeviceDetail_MtSt_Dxl2_ModeInvalid")}
      </p>
      {points.map(([name, encoder]) => (
        <span key={name} data-testid="mt-st-dxl2-point" className="whitespace-nowrap">
          <span className="text-muted-foreground">{name} → </span>
          <span className="font-mono font-semibold tabular-nums">{encoder ?? "—"}</span>
        </span>
      ))}
      <span className="ml-auto text-muted-foreground">{t("DeviceDetail_MtSt_Dxl2_Caution")}</span>
      {preview.warnings.map((warning) => (
        <p key={warning} className="flex w-full gap-1.5 text-[var(--conn-caution-fg)]">
          <AlertTriangle size={14} className="shrink-0" aria-hidden="true" />
          {t(WARNING_KEYS[warning])}
        </p>
      ))}
    </div>
  );
}
