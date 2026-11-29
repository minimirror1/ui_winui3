import { useTranslation } from "react-i18next";

/** Fade-off only: turning on is instant so even a short traffic burst shows at full colour. */
const IDLE_TRANSITION =
  "background-color 350ms ease-out, opacity 350ms ease-out, box-shadow 350ms ease-out";

/**
 * Small activity indicator — colour dot + text label. Extracted from `RailIndicators`'s local
 * `Dot` (§A3) so `routes/diagnostics/ConnectionStatusTab.tsx` can reuse the same serial/server
 * dots instead of re-implementing them.
 *
 * Active: no transition, full colour, opacity 1 and a soft ring glow (helps on the light theme).
 * Idle: colour, opacity and glow fade out together, so the dot never snaps off mid-fade.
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
  const { t } = useTranslation();
  return (
    <span className="flex items-center gap-1.5 text-xs">
      <span
        data-testid={testId}
        title={titleOverride ?? `${title}: ${t(active ? "ActivityDot_Active" : "ActivityDot_Idle")}`}
        className="h-2.5 w-2.5 rounded-full"
        style={{
          backgroundColor: active ? activeColor : "var(--traffic-idle)",
          opacity: active ? 1 : 0.45,
          boxShadow: active
            ? `0 0 0 2px color-mix(in srgb, ${activeColor} 30%, transparent)`
            : "0 0 0 2px transparent",
          transition: active ? "none" : IDLE_TRANSITION,
        }}
      />
      <span>{label}</span>
    </span>
  );
}
