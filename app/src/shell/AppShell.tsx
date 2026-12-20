import { useEffect, type MouseEvent } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import { LayoutDashboard, Settings as SettingsIcon, Stethoscope } from "lucide-react";
import { cn } from "@/lib/cn";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { Toaster } from "@/components/Toaster";
import { HelpSheet } from "@/components/HelpSheet";
import { useLeaveGuard } from "@/components/useLeaveGuard";
import { useTimeSyncEvents } from "@/routes/dashboard/useTimeSyncEvents";
import { MotionTransferIndicator } from "./MotionTransferIndicator";
import { SidebarTrafficIndicators } from "./SidebarTrafficIndicators";
import { StatusAnnouncer } from "./StatusAnnouncer";
import { TitleBar } from "./TitleBar";
import { useDateOverrideEvents } from "./useDateOverrideEvents";
import { useDeviceStatusEvents } from "./useDeviceStatusEvents";
import { useMotionTransferEvents } from "./useMotionTransferEvents";
import { useNavigationRequestStore } from "./navigationRequest";
import { useHelpHotkey } from "./useHelpHotkey";
import { useSpacePlayPause } from "./useSpacePlayPause";
import { ShortcutsOverlay } from "./ShortcutsOverlay";
import { useStatusAnnouncements } from "./useStatusAnnouncements";
import { useWallpaperEvents } from "./useWallpaperEvents";

// Selected: a --primary-subtle tint with --primary text (t19-c7a) — a solid --primary block outweighed
// the page's real primary actions. Hover stays the neutral --muted, so the two never look alike.
const navLinkClass = ({ isActive }: { isActive: boolean }) =>
  cn(
    "flex items-center gap-2 rounded-md px-3 py-2 text-sm transition-colors",
    isActive
      ? "bg-primary-subtle font-medium text-primary"
      : "text-foreground hover:bg-muted",
  );

/** Replaces the WinUI `NavigationView`: sidebar + routed content (`MainWindow.xaml`). */
export function AppShell() {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { guardLeave, leaveDialog } = useLeaveGuard();
  useTimeSyncEvents();
  useDeviceStatusEvents();
  useDateOverrideEvents();
  useMotionTransferEvents();
  useWallpaperEvents();
  useSpacePlayPause();
  useHelpHotkey();
  useStatusAnnouncements();

  // `/devices/:id` has no `/dashboard` prefix, so `NavLink`'s own match can't cover it — 현황
  // is still "where you are" when looking at a device's detail, so it highlights for both.
  const isDashboardActive = pathname === "/dashboard" || pathname.startsWith("/devices/");

  // A route asked for from outside the router (a toast action) — through the same leave guard.
  const navigationRequest = useNavigationRequestStore((state) => state.request);
  useEffect(() => {
    const request = navigationRequest && useNavigationRequestStore.getState().take();
    if (request) {
      const go = () => navigate(request.to, { state: request.state });
      // Another view of the page that is open leaves nothing behind (the two on 운영시간).
      if (request.to.split("?")[0] === pathname) go();
      else guardLeave(go);
    }
  }, [navigationRequest, guardLeave, navigate, pathname]);

  // A sidebar link that leaves the operating-hours page drops its unpushed edits, so it asks first (`useLeaveGuard`).
  // Every other page keeps that store reset — clean — so there the click just navigates.
  const guardedNavigate = (to: string) => (event: MouseEvent<HTMLAnchorElement>) => {
    if (to === pathname) {
      return;
    }
    event.preventDefault();
    guardLeave(() => navigate(to));
  };
  // The same guard for the sidebar's traffic buttons, which have no link default to cancel.
  const guardedGo = (to: string) => {
    if (to !== pathname) {
      guardLeave(() => navigate(to));
    }
  };

  return (
    <div className="flex h-screen flex-col">
      <TitleBar guardLeave={guardLeave} />
      <div className="flex flex-1 overflow-hidden">
        <nav aria-label={t("AppShell_MainNav")} className="flex w-48 shrink-0 flex-col border-r border-border py-2">
          <ul className="space-y-1 px-2">
            <li>
              <Link
                to="/dashboard"
                onClick={guardedNavigate("/dashboard")}
                aria-current={isDashboardActive ? "page" : undefined}
                className={navLinkClass({ isActive: isDashboardActive })}
              >
                <LayoutDashboard size={16} />
                {t("Nav_Dashboard")}
              </Link>
            </li>
            <li>
              <NavLink to="/setup" onClick={guardedNavigate("/setup")} className={navLinkClass}>
                <SettingsIcon size={16} />
                {t("Nav_Setup")}
              </NavLink>
            </li>
            <li>
              <NavLink to="/diagnostics" onClick={guardedNavigate("/diagnostics")} className={navLinkClass}>
                <Stethoscope size={16} />
                {t("Nav_Diagnostics")}
              </NavLink>
            </li>
          </ul>
          <MotionTransferIndicator onNavigate={guardedGo} />
          <SidebarTrafficIndicators onNavigate={guardedGo} />
        </nav>
        {/* The toast strip docks under the page (t19-c18b): `<main>` shrinks while toasts show, nothing floats over it. */}
        <div className="flex min-w-0 flex-1 flex-col">
          <main className="min-h-0 flex-1 overflow-auto p-4">
            <ErrorBoundary resetKey={pathname}>
              <Outlet />
            </ErrorBoundary>
          </main>
          <Toaster />
        </div>
      </div>
      <StatusAnnouncer />
      <HelpSheet />
      <ShortcutsOverlay />
      {leaveDialog}
    </div>
  );
}
