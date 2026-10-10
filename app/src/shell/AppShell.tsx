import { NavLink, Outlet } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  LayoutDashboard,
  Plug,
  Settings as SettingsIcon,
  Stethoscope,
  Unplug,
} from "lucide-react";
import { cn } from "@/lib/cn";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { useTimeSyncEvents } from "@/routes/dashboard/useTimeSyncEvents";
import { useConnectionStore } from "@/stores/connectionStore";
import { TitleBar } from "./TitleBar";
import { RailIndicators } from "./RailIndicators";
import { openConnectionPanel } from "./connectionPanel";
import { useSpacePlayPause } from "./useSpacePlayPause";

const navLinkClass = ({ isActive }: { isActive: boolean }) =>
  cn(
    "flex items-center gap-2 rounded-md px-3 py-2 text-sm transition-colors",
    isActive
      ? "bg-[hsl(var(--primary))] text-[hsl(var(--primary-foreground))]"
      : "text-[hsl(var(--foreground))] hover:bg-[hsl(var(--muted))]",
  );

/** Replaces the WinUI `NavigationView`: sidebar + routed content (`MainWindow.xaml`). */
export function AppShell() {
  const { t } = useTranslation();
  const status = useConnectionStore((state) => state.status);
  useTimeSyncEvents();
  useSpacePlayPause();

  return (
    <div className="flex h-screen flex-col">
      <TitleBar />
      <div className="flex flex-1 overflow-hidden">
        <nav className="flex w-48 shrink-0 flex-col justify-between border-r border-[hsl(var(--border))] py-2">
          <ul className="space-y-1 px-2">
            <li>
              <NavLink to="/dashboard" className={navLinkClass}>
                <LayoutDashboard size={16} />
                {t("Nav_Dashboard")}
              </NavLink>
            </li>
            <li>
              <NavLink to="/setup" className={navLinkClass}>
                <SettingsIcon size={16} />
                {t("Nav_Setup")}
              </NavLink>
            </li>
            <li>
              <NavLink to="/diagnostics" className={navLinkClass}>
                <Stethoscope size={16} />
                {t("Nav_Diagnostics")}
              </NavLink>
            </li>
          </ul>

          <div className="space-y-2 px-2">
            <div className="flex justify-center">
              <button
                type="button"
                onClick={openConnectionPanel}
                aria-label={t("Connect_Text")}
                title={t("Connect_Text")}
                className="flex h-9 w-9 items-center justify-center rounded-md text-[hsl(var(--foreground))] opacity-70 hover:bg-[hsl(var(--muted))] hover:opacity-100"
              >
                {status.connected ? (
                  <Plug size={16} className="text-[var(--conn-success-fg)]" />
                ) : (
                  <Unplug size={16} />
                )}
              </button>
            </div>
            <RailIndicators />
          </div>
        </nav>
        <main className="flex-1 overflow-auto p-4">
          <ErrorBoundary>
            <Outlet />
          </ErrorBoundary>
        </main>
      </div>
    </div>
  );
}
