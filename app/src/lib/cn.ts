/** Joins conditional class names — kept local since no `clsx`/`tailwind-merge` dep exists yet. */
export function cn(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(" ");
}
