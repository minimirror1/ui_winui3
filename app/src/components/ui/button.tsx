import { forwardRef, type ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/cn";

/**
 * Sizes (heights are the hit target, WCAG 2.5.8 wants >= 24×24):
 * - `xs` 24px text action in dense rows (title bar, chip rows); `sm` 32 / `md` 36 / `lg` 40.
 * - `icon` 32×32 icon-only button (default for icons); `icon-sm` 24×24 — the minimum, for dense rows;
 *   `icon-lg` 40×40 — a transport bar's row of equal-weight icon buttons (device detail Stop/Play/Repeat).
 * - `chip` 28px pill (status chips, suggestion chips that act).
 * - `inline` no box at all — a text action inside a sentence (`variant="link"`); inherits the font
 *   size, so pass `text-*` yourself. Inline targets in running text are exempt from 2.5.8.
 *
 * `cn` does not merge Tailwind classes, so `className` must not restate a property the size or
 * variant already sets (height, padding, font size, radius, background) — pick a size instead.
 */
export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "default" | "outline" | "ghost" | "danger" | "link";
  size?: "xs" | "sm" | "md" | "lg" | "icon" | "icon-sm" | "icon-lg" | "chip" | "inline";
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = "default", size = "md", type = "button", ...props }, ref) => (
    <button
      ref={ref}
      type={type}
      className={cn(
        "inline-flex items-center justify-center transition-colors disabled:pointer-events-none",
        // A disabled filled primary goes grey instead of fading: half-opacity --primary under its label
        // was 2.3:1 light / 2.5:1 dark (a muddy blue
        // in dark); --muted-foreground on --muted is 4.73 / 5.81:1. A disabled outline / ghost keeps its
        // box and greys its label (icons follow currentColor) at full opacity — --muted-foreground holds
        // 4.5:1 on the card, canvas and popup surfaces it sits on, where a half-faded label went under 3:1
        // on the canvas. A disabled danger goes the same grey as primary (t19-c10b): half-opacity --danger
        // under its label was 2.4:1 light / 2.5:1 dark on the canvas (the title-bar stop-all). Link still fades.
        (variant === "default" || variant === "danger") && "disabled:bg-muted disabled:text-muted-foreground",
        (variant === "outline" || variant === "ghost") && "disabled:text-muted-foreground",
        variant === "link" && "disabled:opacity-50",
        variant !== "link" && "font-medium",
        // Fixed-height boxes: a wrapped label would spill out. An inline text action flows with its sentence.
        size !== "inline" && "whitespace-nowrap",
        size === "xs" && "h-6 rounded-md px-2 text-xs",
        size === "sm" && "h-8 rounded-md px-2.5 text-xs",
        size === "md" && "h-9 rounded-md px-3 text-sm",
        size === "lg" && "h-10 rounded-md px-4 text-base",
        size === "icon" && "h-8 w-8 shrink-0 rounded-md",
        size === "icon-sm" && "h-6 w-6 shrink-0 rounded-md",
        size === "icon-lg" && "h-10 w-10 shrink-0 rounded-md",
        size === "chip" && "h-7 rounded-full px-2.5 text-xs",
        size === "inline" && "rounded-sm",
        variant === "default" &&
          "bg-primary text-primary-foreground hover:opacity-90",
        variant === "outline" &&
          "border border-border hover:bg-muted",
        variant === "ghost" && "hover:bg-muted",
        variant === "danger" &&
          "bg-[var(--danger)] text-danger-foreground hover:opacity-90",
        variant === "link" && "underline underline-offset-2 hover:opacity-80",
        className,
      )}
      {...props}
    />
  ),
);
Button.displayName = "Button";
