import { NavLink, Outlet } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  Activity,
  Clock,
  LayoutDashboard,
  Plug,
  Server,
  Settings as SettingsIcon,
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

const navGroupHeaderClass =
  "block px-3 pb-1 pt-2 text-[11px] font-medium uppercase tracking-wide text-[hsl(var(--muted-foreground))]";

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
          <ul className="space-y-3 px-2">
            <li>
              <span id="nav-group-operate" className={navGroupHeaderClass}>
                {t("Nav_Operate")}
              </span>
              <ul aria-labelledby="nav-group-operate">
                <li>
                  <NavLink to="/dashboard" className={navLinkClass}>
                    <LayoutDashboard size={16} />
                    {t("Nav_Dashboard")}
                  </NavLink>
                </li>
              </ul>
            </li>
            <li>
              <span id="nav-group-setup" className={navGroupHeaderClass}>
                {t("Nav_Setup")}
              </span>
              <ul aria-labelledby="nav-group-setup">
                <li>
                  <NavLink to="/settings" end className={navLinkClass}>
                    <SettingsIcon size={16} />
                    {t("Nav_Settings")}
                  </NavLink>
                </li>
                <li>
                  <NavLink to="/settings/backend" className={navLinkClass}>
                    <SettingsIcon size={16} />
                    {t("BackendSettings_Title.Text")}
                  </NavLink>
                </li>
                <li>
                  <NavLink to="/operating-hours" className={navLinkClass}>
                    <Clock size={16} />
                    {t("OperatingHours_Title")}
                  </NavLink>
                </li>
              </ul>
            </li>
            <li>
              <span id="nav-group-diagnostics" className={navGroupHeaderClass}>
                {t("Nav_Diagnostics")}
              </span>
              <ul aria-labelledby="nav-group-diagnostics">
                <li>
                  <NavLink to="/serial-monitor" className={navLinkClass}>
                    <Activity size={16} />
                    {t("SerialMonitor_Title")}
                  </NavLink>
                </li>
                <li>
                  <NavLink to="/server-monitor" className={navLinkClass}>
                    <Server size={16} />
                    {t("ServerMonitor_Title")}
                  </NavLink>
                </li>
              </ul>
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
