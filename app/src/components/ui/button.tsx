import { forwardRef, type ButtonHTMLAttributes, type MouseEvent, type ReactNode } from "react";
import { Check, Loader2 } from "lucide-react";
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
 *
 * Async state (t19-c15b):
 * - `icon` is the leading icon (13–14px lucide, aria-hidden). Passing it gives the button a fixed icon slot, so
 *   `pending` / `succeeded` swap the glyph in place with no layout shift.
 * - `pending` shows a turning `Loader2` in the icon slot (or centred over the label when there is no `icon`; the
 *   label goes transparent, not hidden, so the width and the accessible name stay). It sets `aria-busy` and
 *   `aria-disabled` and swallows clicks, but keeps the button focusable: a keyboard user who pressed it is not
 *   thrown to `<body>` while it runs. A caller that must also block it while *other* work runs still passes
 *   `disabled` as before.
 * - `succeeded` briefly shows a `Check` in the icon slot (success-tinted on outline/ghost, label colour on filled) (drive it with `useTransientSuccess`).
 *   It is visual only — the toast / status line that already reports the result is what screen readers hear.
 */
export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "default" | "outline" | "ghost" | "danger" | "link";
  size?: "xs" | "sm" | "md" | "lg" | "icon" | "icon-sm" | "icon-lg" | "chip" | "inline";
  icon?: ReactNode;
  pending?: boolean;
  succeeded?: boolean;
}

const ICON_SLOT = "inline-flex size-3.5 shrink-0 items-center justify-center";

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  (
    { className, variant = "default", size = "md", type = "button", icon, pending, succeeded, children, onClick, ...props },
    ref,
  ) => {
    const spinner = <Loader2 size={14} className="motion-safe:animate-spin" aria-hidden="true" data-pending-spinner="" />;
    // On a filled button the check keeps the label colour: green on --primary was under 3:1.
    const filled = variant === "default" || variant === "danger";
    const check = (
      <Check
        size={14}
        strokeWidth={2.75}
        className={filled ? undefined : "text-[var(--conn-success-fg)]"}
        aria-hidden="true"
        data-succeeded-check=""
      />
    );
    const hasSlot = icon !== undefined;
    const content = hasSlot ? (
      <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
        <span className={ICON_SLOT}>{pending ? spinner : succeeded ? check : icon}</span>
        {children}
      </span>
    ) : pending ? (
      <>
        <span className="opacity-0">{children}</span>
        <span className="absolute inset-0 flex items-center justify-center">{spinner}</span>
      </>
    ) : (
      children
    );
    return (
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
        variant === "default" && !pending &&
          "bg-primary text-primary-foreground hover:opacity-90",
        variant === "outline" &&
          "border border-border hover:bg-muted",
        variant === "ghost" && "hover:bg-muted",
        variant === "danger" && !pending &&
          "bg-[var(--danger)] text-danger-foreground hover:opacity-90",
        variant === "link" && "underline underline-offset-2 hover:opacity-80",
        // Pending keeps focus (aria-disabled, not disabled) but looks and acts like the disabled state.
        pending && "pointer-events-none",
        // A busy primary mutes to --primary-subtle with a --primary label/spinner (>= 4.5:1 both themes, see
        // theme-contrast.test.ts) instead of staying full blue; the base fills (primary and danger) are left
        // out above because `cn` has no twMerge, so two bg utilities would race on CSS order (t19-c17b, c18a).
        pending && variant === "default" && "bg-primary-subtle text-primary",
        // A busy danger mutes the same way: --danger label/spinner on the pale --danger-subtle (t19-c18b).
        pending && variant === "danger" && "bg-[var(--danger-subtle)] text-[color:var(--danger)]",
        pending && (variant === "outline" || variant === "ghost") && "text-muted-foreground",
        pending && !hasSlot && "relative",
        className,
      )}
      {...props}
      aria-busy={pending ? true : props["aria-busy"]}
      aria-disabled={pending ? true : props["aria-disabled"]}
      onClick={(event: MouseEvent<HTMLButtonElement>) => {
        if (pending) {
          event.preventDefault();
          return;
        }
        onClick?.(event);
      }}
    >
      {content}
    </button>
    );
  },
);
Button.displayName = "Button";
