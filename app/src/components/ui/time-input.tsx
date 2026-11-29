import { useEffect, useId, useRef, useState, type ChangeEvent, type FocusEvent, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/cn";
import { Input, type InputProps } from "./input";

const DAY_MINUTES = 24 * 60;
const COMPLETE = /^\d{2}:\d{2}$/;
const LENIENT = /^(\d{1,2}):(\d{1,2})$/;

/** `"HH:MM"` (or a one-digit hour/minute, `"9:5"`) as minutes since midnight; `null` unless within 00:00–23:59. */
function parseTime24(text: string): number | null {
  const match = LENIENT.exec(text);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  return hours <= 23 && minutes <= 59 ? hours * 60 + minutes : null;
}

function formatTime24(minutes: number): string {
  const wrapped = ((minutes % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES;
  return `${String(Math.floor(wrapped / 60)).padStart(2, "0")}:${String(wrapped % 60).padStart(2, "0")}`;
}

/**
 * What typing leaves in the field: digits and one colon, with the colon put in for the operator —
 * after two digits (`"13"` → `"13:"`), or after one that cannot start an hour (`"9"` → `"09:"`), and
 * three or four bare digits (a paste) split the same way (`"930"` → `"09:30"`, `"1230"` → `"12:30"`).
 */
function formatTyped(raw: string): string {
  const text = raw.replace(/[^\d:]/g, "");
  const colon = text.indexOf(":");
  if (colon >= 0) {
    return (text.slice(0, colon + 1) + text.slice(colon + 1).replace(/:/g, "")).slice(0, 5);
  }
  if (text === "") return "";
  if (text.length === 1) return Number(text) >= 3 ? `0${text}:` : text;
  if (text.length === 2) return `${text}:`;
  if (text.length === 3) {
    return Number(text.slice(0, 2)) <= 23 ? `${text.slice(0, 2)}:${text[2]}` : `0${text[0]}:${text.slice(1)}`;
  }
  return `${text.slice(0, 2)}:${text.slice(2, 4)}`;
}

export interface TimeInput24Props
  extends Omit<InputProps, "type" | "value" | "defaultValue" | "onChange" | "inputMode" | "maxLength" | "placeholder"> {
  /** `"HH:MM"` (00:00–23:59), or `""` for no time. */
  value: string;
  /** Called with a valid `"HH:MM"` as soon as the field holds one, and with `""` when it is emptied (unless `required`). */
  onChange: (value: string) => void;
  /** Whether the field holds text that is not a time (set on blur, cleared once it is one again or `value` changes). */
  onInvalidChange?: (invalid: boolean) => void;
}

/**
 * A strictly 24-hour `"HH:MM"` text field, in place of `<input type="time">`, whose display follows the
 * OS locale (`오전 09:00`, `09:00 AM`) although schedules are 00:00–23:59.
 *
 * Typing puts the colon in (`formatTyped`); leaving the field pads a one-digit hour or minute (`"9:5"` →
 * `"09:05"`). Text that is not a time (`"24:00"`, `"12:60"`, `"09:"`, empty when `required`) is never thrown
 * away: it stays as typed, marked `aria-invalid`, `onChange` is not called, and `onInvalidChange(true)` lets the
 * owner say so and hold its sends. ↑/↓ step one minute, Shift+↑/↓ ten, PageUp/PageDown one hour, wrapping
 * within the day; the steps are in the field's description (`TimeInput_FormatHint`), after any the owner passes.
 *
 * A `value` from outside (undo, a load, a prefill) replaces whatever is in the field.
 */
export function TimeInput24({
  value,
  onChange,
  onInvalidChange,
  onBlur,
  onKeyDown,
  required,
  readOnly,
  "aria-invalid": ariaInvalid,
  "aria-describedby": ariaDescribedBy,
  className,
  ...props
}: TimeInput24Props) {
  const { t } = useTranslation();
  const hintId = useId();
  const [draft, setDraft] = useState(value);
  const [invalid, setInvalid] = useState(false);
  const [shownValue, setShownValue] = useState(value);

  if (value !== shownValue) {
    setShownValue(value);
    setDraft(value);
    setInvalid(false);
  }

  const onInvalidChangeRef = useRef(onInvalidChange);
  onInvalidChangeRef.current = onInvalidChange;
  const reportedInvalid = useRef(false);
  // Reported after the commit, so a reset by a new `value` (set during render) is reported too.
  useEffect(() => {
    if (invalid !== reportedInvalid.current) {
      reportedInvalid.current = invalid;
      onInvalidChangeRef.current?.(invalid);
    }
  }, [invalid]);

  /** Shows `text` and passes it on when it is a whole time (or an allowed empty field). */
  const commit = (text: string) => {
    setDraft(text);
    if (COMPLETE.test(text) && parseTime24(text) !== null) {
      setInvalid(false);
      if (text !== value) onChange(text);
    } else if (text === "" && !required) {
      setInvalid(false);
      if (value !== "") onChange("");
    }
  };

  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    const deleting = (event.nativeEvent as InputEvent).inputType?.startsWith("delete");
    commit(deleting ? event.target.value : formatTyped(event.target.value));
  };

  const handleBlur = (event: FocusEvent<HTMLInputElement>) => {
    const minutes = parseTime24(draft);
    if (minutes !== null) {
      commit(formatTime24(minutes));
    } else {
      setInvalid(draft !== "" || Boolean(required));
    }
    onBlur?.(event);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    onKeyDown?.(event);
    const step =
      event.key === "ArrowUp" ? (event.shiftKey ? 10 : 1)
      : event.key === "ArrowDown" ? (event.shiftKey ? -10 : -1)
      : event.key === "PageUp" ? 60
      : event.key === "PageDown" ? -60
      : 0;
    if (step === 0 || readOnly || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    const current = parseTime24(draft);
    commit(current === null ? "00:00" : formatTime24(current + step));
  };

  const describedBy = [ariaDescribedBy, hintId].filter(Boolean).join(" ");

  return (
    <>
      <Input
        {...props}
        // Invalid shows on the field itself too, not only in the owner's message (which may be scrolled away).
        className={cn("aria-invalid:border-[var(--conn-critical)]", className)}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        spellCheck={false}
        maxLength={5}
        placeholder={t("TimeInput_Placeholder")}
        required={required}
        readOnly={readOnly}
        value={draft}
        aria-invalid={invalid || ariaInvalid || undefined}
        aria-describedby={describedBy}
        onChange={handleChange}
        onBlur={handleBlur}
        onKeyDown={handleKeyDown}
      />
      {/* Referenced by id only, and hidden. Name the field with `aria-label` or `<label htmlFor>`, not a wrapping <label>:
          browsers leave hidden text out of the name, but a wrapping label's text content would still carry it. */}
      <span id={hintId} hidden>
        {t("TimeInput_FormatHint")}
      </span>
    </>
  );
}
