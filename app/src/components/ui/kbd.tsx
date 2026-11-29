import type { HTMLAttributes } from "react";
import { cn } from "@/lib/cn";

export interface KbdProps extends HTMLAttributes<HTMLElement> {
  /**
   * `default` — `--foreground` on a `--muted` cap (a pair `theme-contrast.test.ts` already holds to
   * 4.5:1 in both themes), for plain surfaces such as the help sheet.
   * `inherit` — transparent cap drawn in `currentColor`, for a key cap inside a filled control (a
   * danger/primary Button), so it keeps exactly the contrast of the control's own label.
   */
  tone?: "default" | "inherit";
}

/**
 * A small key cap (`<kbd>`) for keyboard shortcut hints. When it sits next to a control whose
 * shortcut is already announced (`aria-keyshortcuts`), pass `aria-hidden` so it stays out of the
 * accessible name.
 */
export function Kbd({ tone = "default", className, ...props }: KbdProps) {
  return (
    <kbd
      className={cn(
        "inline-flex items-center rounded border px-1 font-mono text-[10px] font-medium leading-4",
        tone === "default" &&
          "border-[hsl(var(--border))] bg-[hsl(var(--muted))] text-[hsl(var(--foreground))]",
        tone === "inherit" && "border-current bg-transparent text-current",
        className,
      )}
      {...props}
    />
  );
}
