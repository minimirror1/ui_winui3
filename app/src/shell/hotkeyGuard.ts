import { isFormControl } from "./isFormControl";

/**
 * Whether this keystroke belongs to text entry: an IME composition in progress (Hangul/pinyin —
 * `isComposing`, or the legacy 229 keyCode some webviews still send for the composing keydown), or
 * focus / the event target in a form control or `contenteditable` (`isFormControl`).
 */
export function isTypingTarget(event: KeyboardEvent): boolean {
  if (event.isComposing || event.keyCode === 229) {
    return true;
  }
  return isFormControl(document.activeElement) || (event.target instanceof Element && isFormControl(event.target));
}

/** Whether any dialog (modal or not — the same check as `useHelpHotkey`) is open. */
export function dialogOpen(): boolean {
  return document.querySelector('[role="dialog"]') !== null;
}

/**
 * The common gate for the screen-level single-key shortcuts (`?`, device detail 1–4 / [ ],
 * serial monitor P / Alt+L): not already handled, not auto-repeat, not while typing, not while a
 * dialog is open. Modifier checks stay with each shortcut, since each allows a different set.
 */
export function hotkeyBlocked(event: KeyboardEvent): boolean {
  return event.defaultPrevented || event.repeat || isTypingTarget(event) || dialogOpen();
}
