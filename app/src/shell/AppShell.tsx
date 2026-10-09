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

const railIconLinkClass = ({ isActive }: { isActive: boolean }) =>
  cn(
    "flex items-center gap-2 rounded-md px-2 py-1.5 text-xs transition-colors",
    isActive
      ? "bg-[hsl(var(--primary))] text-[hsl(var(--primary-foreground))]"
      : "text-[hsl(var(--foreground))] opacity-70 hover:bg-[hsl(var(--muted))] hover:opacity-100",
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
              <NavLink to="/settings" className={navLinkClass}>
                <SettingsIcon size={16} />
                {t("Nav_Settings")}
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
            <ul className="flex flex-col gap-1">
              <li>
                <NavLink
                  to="/serial-monitor"
                  className={railIconLinkClass}
                  title={t("SerialMonitor_Title")}
                  aria-label={t("SerialMonitor_Title")}
                >
                  <Activity size={16} />
                  <span className="truncate">{t("SerialMonitor_Title")}</span>
                </NavLink>
              </li>
              <li>
                <NavLink
                  to="/server-monitor"
                  className={railIconLinkClass}
                  title={t("ServerMonitor_Title", { defaultValue: "Server Monitor" })}
                  aria-label={t("ServerMonitor_Title", { defaultValue: "Server Monitor" })}
                >
                  <Server size={16} />
                  <span className="truncate">
                    {t("ServerMonitor_Title", { defaultValue: "Server Monitor" })}
                  </span>
                </NavLink>
              </li>
              <li>
                <NavLink
                  to="/settings/backend"
                  className={railIconLinkClass}
                  title={t("BackendSettings_Title.Text", { defaultValue: "Backend Settings" })}
                  aria-label={t("BackendSettings_Title.Text", { defaultValue: "Backend Settings" })}
                >
                  <SettingsIcon size={16} />
                  <span className="truncate">
                    {t("BackendSettings_Title.Text", { defaultValue: "Backend Settings" })}
                  </span>
                </NavLink>
              </li>
              <li>
                <NavLink
                  to="/operating-hours"
                  className={railIconLinkClass}
                  title={t("OperatingHours_Title", { defaultValue: "Operating Hours Sync" })}
                  aria-label={t("OperatingHours_Title", { defaultValue: "Operating Hours Sync" })}
                >
                  <Clock size={16} />
                  <span className="truncate">
                    {t("OperatingHours_Title", { defaultValue: "Operating Hours Sync" })}
                  </span>
                </NavLink>
              </li>
            </ul>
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
