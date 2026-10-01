import { forwardRef, type SelectHTMLAttributes } from "react";
import { cn } from "@/lib/cn";

export type SelectProps = SelectHTMLAttributes<HTMLSelectElement>;

/**
 * Port of WinUI `ComboBox` — a plain native `<select>` styled to match, not a Radix/Popover
 * combobox. Keeps the UI primitives lean per the Phase 9a scope; revisit if a screen needs
 * search-as-you-type or rich item templates.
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
