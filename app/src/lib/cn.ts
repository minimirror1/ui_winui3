import { extendTailwindMerge } from "tailwind-merge";

/**
 * Repo tokens tailwind-merge cannot infer from class names (app.css `@theme`). Without this,
 * `shadow-surface` reads as a shadow *colour* and would not replace `shadow-sm`.
 * (`text-2xs` already parses as a font size; colour tokens like `bg-switch-off` as colours.)
 */
const twMerge = extendTailwindMerge({
  extend: { theme: { shadow: ["surface", "surface-hover"] } },
});

/** Joins conditional class names; a later class wins over an earlier one for the same property. */
export function cn(...classes: Array<string | false | null | undefined>): string {
  return twMerge(classes.filter(Boolean).join(" "));
}
