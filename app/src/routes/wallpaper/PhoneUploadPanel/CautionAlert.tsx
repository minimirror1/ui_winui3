import type { ReactNode } from "react";
import { TriangleAlert, type LucideIcon } from "lucide-react";

/** The caution callout of this panel. `role="alert"` only when it answers something the user just did. */
export function CautionAlert({
  children,
  icon: Icon = TriangleAlert,
  live = true,
}: {
  children: ReactNode;
  icon?: LucideIcon;
  live?: boolean;
}) {
  return (
    <div
      role={live ? "alert" : undefined}
      className="flex items-start gap-2 rounded-md border-l-4 border-l-[color:var(--callout-caution-border)] bg-[var(--conn-caution-bg)] px-2.5 py-2 text-xs text-foreground"
    >
      <Icon size={14} aria-hidden="true" className="mt-px shrink-0 text-[color:var(--conn-caution-fg)]" />
      <div className="min-w-0 space-y-1">{children}</div>
    </div>
  );
}
