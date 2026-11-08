import { forwardRef, type SelectHTMLAttributes } from "react";
import { cn } from "@/lib/cn";

export type SelectProps = SelectHTMLAttributes<HTMLSelectElement>;

/**
 * Port of WinUI `ComboBox` — a plain native `<select>` styled to match, not a Radix/Popover
 * combobox. Keeps the UI primitives lean per the Phase 9a scope; revisit if a screen needs
 * search-as-you-type or rich item templates.
 *
 * The popup list is drawn by the OS, so its colors come from `app.css` (`color-scheme` per theme and
 * the `select option` pair), not from classes here — and this is the only place a raw `<select>` may
 * be rendered (`test/native-controls.test.ts`).
 */
export const Select = forwardRef<HTMLSelectElement, SelectProps>(
  ({ className, children, ...props }, ref) => (
    <select
      ref={ref}
      className={cn(
        "h-9 rounded-md border border-[hsl(var(--border))] bg-transparent px-2 text-sm",
        "disabled:pointer-events-none disabled:opacity-50",
        className,
      )}
      {...props}
    >
      {children}
    </select>
  ),
);
Select.displayName = "Select";
