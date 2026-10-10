import { cn } from "@/lib/cn";

/**
 * Small activity indicator — colour dot + text label. Extracted from `RailIndicators`'s local
 * `Dot` (§A3) so `routes/diagnostics/ConnectionStatusTab.tsx` can reuse the same serial/server
 * dots instead of re-implementing them.
 */
export function ActivityDot({
  testId,
  title,
  active,
  activeColor,
  label,
  titleOverride,
}: {
  testId: string;
  title: string;
  active: boolean;
  activeColor: string;
  label: string;
  /** Used verbatim instead of the generic `${title}: active/idle` composition — for a dot whose
   * tooltip must match its enclosing button's (already-localized) tooltip exactly. */
  titleOverride?: string;
}) {
  return (
    <span className="flex items-center gap-1.5 text-xs">
      <span
        data-testid={testId}
        title={titleOverride ?? `${title}: ${active ? "active" : "idle"}`}
        className={cn("h-2 w-2 rounded-full transition-colors duration-300")}
        style={{ backgroundColor: active ? activeColor : "var(--traffic-idle)", opacity: active ? 1 : 0.45 }}
      />
      <span>{label}</span>
    </span>
  );
}
