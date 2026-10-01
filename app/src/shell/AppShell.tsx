import { Outlet } from "react-router";
import { TitleBar } from "./TitleBar";
import { RailIndicators } from "./RailIndicators";

/** Replaces the WinUI `NavigationView`: sidebar + routed content. */
export function AppShell() {
  return (
    <div className="flex h-screen flex-col">
      <TitleBar />
      <div className="flex flex-1 overflow-hidden">
        <nav className="w-48 shrink-0 border-r border-[hsl(var(--border))] py-2">
          <RailIndicators />
        </nav>
        <main className="flex-1 overflow-auto p-4">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
