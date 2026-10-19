/**
 * Whether `target` is somewhere the user types text: an `input`/`textarea`/`select`, a
 * `contenteditable` host (or a descendant of one), or an ARIA `role="textbox"`. Shared by the
 * global key shortcuts (`useSpacePlayPause`, `StopAllButton`'s Escape) so they stay out of the way
 * of typing.
 */
export function isFormControl(target: Element | null): boolean {
  if (!target) {
    return false;
  }
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
    return true;
  }
  if ((target as HTMLElement).isContentEditable) {
    return true;
  }
  return target.getAttribute("role") === "textbox";
}
