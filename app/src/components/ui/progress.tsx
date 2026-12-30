import type { CSSProperties } from "react";
import { cn } from "@/lib/cn";

export interface ProgressProps {
  /** 0–100. */
  value: number;
  className?: string;
  /** Port of WinUI `ProgressBar`'s `IsIndeterminate` — an unbounded scanning/loading state. */
  indeterminate?: boolean;
  /** `md` 6px — the default bar; `xs` 3px — a passive meter inside a card (motion playback). */
  size?: "xs" | "md";
  /** Indicator colour when it is not `--primary` (a status tone). A CSS colour or `var(--token)`. */
  color?: string;
  /** The bar sits on the page canvas or a hover fill, where the `--muted` track cannot be seen. */
  onCanvas?: boolean;
  /** Visible caption above the bar (left); also the bar's accessible name. */
  label?: string;
  /** Accessible name without a visible caption, for a bar whose caption is drawn next to it. */
  ariaLabel?: string;
  /** Show the rounded percentage at the right of the caption row (determinate only). */
  showValue?: boolean;
}

/**
 * Port of WinUI `ProgressBar` — a plain div-based bar, no Radix dep. One primitive for every bar in the app
 * (scan, operating-hours batch, motion transfer, update download, connection test, wizard, motion playback):
 * track `--muted`, indicator `--primary` (or `color`), fully rounded. Indeterminate is a sliding third that only
 * moves under `motion-safe`; with reduced motion it stands still (still clearly "running", just not animated).
 */
export function Progress({ value, className, indeterminate, size = "md", color, label, ariaLabel, showValue, onCanvas }: ProgressProps) {
  const clamped = Math.min(Math.max(value, 0), 100);
  const indicatorStyle: CSSProperties = {
    ...(indeterminate ? {} : { width: `${clamped}%` }),
    ...(color ? { backgroundColor: color } : {}),
  };
  const bar = (
    <div
      role="progressbar"
      aria-label={ariaLabel ?? label}
      aria-valuenow={indeterminate ? undefined : Math.round(clamped)}
      aria-valuemin={0}
      aria-valuemax={100}
      className={cn(
        "w-full overflow-hidden rounded-full",
        onCanvas ? "bg-border" : "bg-muted",
        size === "md" && "h-1.5",
        size === "xs" && "h-[3px]",
        !label && !showValue && className,
      )}
    >
      <div
        data-indicator=""
        className={cn(
          "h-full rounded-full",
          !color && "bg-primary",
          indeterminate ? "w-1/3 motion-safe:animate-[progress-indeterminate_1.4s_ease-in-out_infinite]" : "transition-[width]",
        )}
        style={indicatorStyle}
      />
    </div>
  );
  if (!label && !showValue) {
    return bar;
  }
  return (
    <div className={cn("space-y-1", className)}>
      <div className="flex items-baseline justify-between gap-2 text-xs text-muted-foreground">
        <span className="min-w-0">{label}</span>
        {showValue && !indeterminate && <span className="shrink-0 tabular-nums">{Math.round(clamped)}%</span>}
      </div>
      {bar}
    </div>
  );
}
