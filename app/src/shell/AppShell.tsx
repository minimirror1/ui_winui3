import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { LayoutDashboard, Settings as SettingsIcon, Stethoscope } from "lucide-react";
import { cn } from "@/lib/cn";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { HelpSheet } from "@/components/HelpSheet";
import { useTimeSyncEvents } from "@/routes/dashboard/useTimeSyncEvents";
import { TitleBar } from "./TitleBar";
import { useHelpHotkey } from "./useHelpHotkey";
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
  const { pathname } = useLocation();
  useTimeSyncEvents();
  useSpacePlayPause();
  useHelpHotkey();

  // `/devices/:id` has no `/dashboard` prefix, so `NavLink`'s own match can't cover it — 현황
  // is still "where you are" when looking at a device's detail, so it highlights for both.
  const isDashboardActive = pathname === "/dashboard" || pathname.startsWith("/devices/");

  return (
    <div className="flex h-screen flex-col">
      <TitleBar />
      <div className="flex flex-1 overflow-hidden">
        <nav className="flex w-48 shrink-0 flex-col border-r border-[hsl(var(--border))] py-2">
          <ul className="space-y-1 px-2">
            <li>
              <Link
                to="/dashboard"
                aria-current={isDashboardActive ? "page" : undefined}
                className={navLinkClass({ isActive: isDashboardActive })}
              >
                <LayoutDashboard size={16} />
                {t("Nav_Dashboard")}
              </Link>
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
        </nav>
        <main className="flex-1 overflow-auto p-4">
          <ErrorBoundary>
            <Outlet />
          </ErrorBoundary>
        </main>
      </div>
      <HelpSheet />
    </div>
  );
}
