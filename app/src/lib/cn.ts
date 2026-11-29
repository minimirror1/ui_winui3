/**
 * Joins conditional class names — kept local since no `clsx`/`tailwind-merge` dep exists yet.
 * It does NOT resolve conflicts: a `className="hidden"` passed to a component whose base classes
 * include `inline-flex` loses (CSS order decides). Toggle visibility on a wrapper element instead.
 */
export function cn(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(" ");
}
