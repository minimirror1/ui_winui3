import { forwardRef, type ReactNode } from "react";
import { cn } from "@/lib/cn";

/** One choice of a radio group as a bordered box — the whole box is the label. `children` is the line(s) under the title. */
export const RadioCard = forwardRef<
  HTMLInputElement,
  {
    name: string;
    checked: boolean;
    onSelect: () => void;
    title: ReactNode;
    /** A word after the title, e.g. "recommended". */
    badge?: string;
    /** Ties the text under the title to the radio, so it is read after the title rather than as part of its name. */
    descriptionId?: string;
    children?: ReactNode;
    className?: string;
  }
>(function RadioCard({ name, checked, onSelect, title, badge, descriptionId, children, className }, ref) {
  return (
    <label
      className={cn(
        "flex cursor-pointer items-start gap-2 rounded-md border px-3 py-2 text-sm",
        checked ? "border-primary bg-primary-subtle" : "border-border hover:bg-muted",
        className,
      )}
    >
      <input
        ref={ref}
        type="radio"
        name={name}
        checked={checked}
        aria-labelledby={descriptionId && `${descriptionId}-title`}
        aria-describedby={descriptionId}
        onChange={onSelect}
        className="mt-0.5 size-4 shrink-0 accent-primary"
      />
      <span className="min-w-0 space-y-1">
        <span id={descriptionId && `${descriptionId}-title`} className="block font-medium">
          {title}
          {badge && (
            <>
              {" "}
              <span className="ml-1 rounded bg-[var(--conn-success-bg)] px-1.5 py-0.5 text-2xs font-semibold text-[var(--conn-success-fg)]">
                {badge}
              </span>
            </>
          )}
        </span>
        {children && (
          <span id={descriptionId} className="block text-xs text-muted-foreground">
            {children}
          </span>
        )}
      </span>
    </label>
  );
});
