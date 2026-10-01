import { cn } from "@/lib/cn";

export interface ProgressProps {
  /** 0–100. */
  value: number;
  className?: string;
  /** Port of WinUI `ProgressBar`'s `IsIndeterminate` — an unbounded scanning/loading state. */
  indeterminate?: boolean;
}

/** Port of WinUI `ProgressBar` — a plain div-based bar, no Radix dep. */
export function Progress({ value, className, indeterminate }: ProgressProps) {
  return (
    <div
      role="progressbar"
      aria-valuenow={indeterminate ? undefined : Math.round(value)}
      aria-valuemin={0}
      aria-valuemax={100}
      className={cn("h-1.5 w-full overflow-hidden rounded-full bg-[hsl(var(--muted))]", className)}
    >
      <div
        className={cn(
          "h-full rounded-full bg-[hsl(var(--primary))] transition-[width]",
          indeterminate && "w-1/3 animate-pulse",
        )}
        style={indeterminate ? undefined : { width: `${Math.min(Math.max(value, 0), 100)}%` }}
      />
    </div>
  );
}
