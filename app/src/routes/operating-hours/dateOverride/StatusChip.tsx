import type { ReactNode } from "react";
import { CircleCheck, CirclePause, CircleX, Clock, History, LoaderCircle, TriangleAlert, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/cn";

export type StatusTone = "success" | "active" | "caution" | "critical" | "muted" | "outline" | "held";

const TONE: Record<StatusTone, { className: string; icon: LucideIcon }> = {
  success: { className: "bg-[var(--conn-success-bg)] text-[var(--conn-success-fg)]", icon: CircleCheck },
  active: { className: "bg-[var(--ops-override-subtle)] text-[var(--ops-override)]", icon: LoaderCircle },
  caution: { className: "bg-[var(--conn-caution-bg)] text-[var(--conn-caution-fg)]", icon: TriangleAlert },
  critical: {
    className: "border-[var(--conn-critical)] bg-[var(--danger-subtle)] text-[var(--conn-critical)]",
    icon: CircleX,
  },
  muted: { className: "bg-muted text-muted-foreground", icon: History },
  outline: { className: "border-border-strong text-muted-foreground", icon: Clock },
  held: { className: "bg-muted text-foreground", icon: CirclePause },
};

/** A status in words, with an icon and a colour that say the same — never the colour alone. */
export function StatusChip({ tone, children }: { tone: StatusTone; children: ReactNode }) {
  const { className, icon: Icon } = TONE[tone];
  return (
    <span
      data-tone={tone}
      className={cn(
        "inline-flex max-w-full items-center gap-1.5 rounded-md border border-transparent px-2 py-0.5 text-xs font-semibold",
        className,
      )}
    >
      <Icon size={13} aria-hidden="true" className={cn("shrink-0", tone === "active" && "motion-safe:animate-spin")} />
      <span>{children}</span>
    </span>
  );
}
