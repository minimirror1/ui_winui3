import type { MouseEvent } from "react";
import { NavLink } from "react-router-dom";
import { cn } from "@/lib/cn";

/**
 * Sub-navigation for a tabbed section route (`/setup/:section`, `/diagnostics/:section`) — plain
 * `NavLink`s inside a labelled `<nav>`, not `role="tab"`, so Back/Forward and deep links work and
 * `aria-current="page"` marks the active one for free. Not `end`: a sub-page such as
 * `/setup/server/connect` keeps its section's tab marked. `onNavigate` sees each click first and may
 * `preventDefault()` it to navigate later itself (the unsaved-edits guard).
 */
export function SectionTabs({
  label,
  items,
  onNavigate,
}: {
  label: string;
  items: { to: string; label: string }[];
  onNavigate?: (event: MouseEvent<HTMLAnchorElement>, to: string) => void;
}) {
  return (
    <nav aria-label={label}>
      <ul className="flex gap-1 border-b border-[hsl(var(--border))]">
        {items.map((item) => (
          <li key={item.to}>
            <NavLink
              to={item.to}
              onClick={onNavigate && ((event) => onNavigate(event, item.to))}
              className={({ isActive }) =>
                cn(
                  "block px-3 py-2 text-sm font-medium",
                  isActive
                    ? "border-b-2 border-[hsl(var(--primary))] text-[hsl(var(--foreground))]"
                    : "text-[hsl(var(--muted-foreground))]",
                )
              }
            >
              {item.label}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
