import { describe, expect, it, vi } from "vitest";
import { act, render } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { ROUTER_FUTURE } from "@/routerFuture";
import { AppShell } from "./AppShell";

// The real TitleBar (connection trigger, server chip, time-sync badge) and sidebar stay mounted;
// only their IPC is stubbed, rejecting the way it does outside a Tauri webview.
vi.mock("@/ipc/app", () => ({ getAppVersion: vi.fn().mockRejectedValue(new Error("no backend")) }));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ minimize: vi.fn(), toggleMaximize: vi.fn(), close: vi.fn() }),
}));
vi.mock("@/ipc/settings", () => ({
  getAppSettings: vi.fn().mockRejectedValue(new Error("no backend")),
  getTimeSyncStatus: vi.fn().mockRejectedValue(new Error("no backend")),
  setVirtualMode: vi.fn(),
}));
vi.mock("@/ipc/serial", () => ({
  listSerialPorts: vi.fn().mockRejectedValue(new Error("no backend")),
  serialConnect: vi.fn(),
  serialDisconnect: vi.fn(),
  serialStatus: vi.fn().mockRejectedValue(new Error("no backend")),
}));

describe("AppShell live regions", () => {
  it("has exactly one status live region: the shared StatusAnnouncer", async () => {
    let container!: HTMLElement;
    await act(async () => {
      container = render(
        <MemoryRouter future={ROUTER_FUTURE} initialEntries={["/somewhere"]}>
          <Routes>
            <Route element={<AppShell />}>
              <Route path="*" element={null} />
            </Route>
          </Routes>
        </MemoryRouter>,
      ).container;
    });
    const regions = container.querySelectorAll('[role="status"], [aria-live]');
    expect(regions).toHaveLength(1);
    expect(regions[0]).toHaveAttribute("data-status-announcer");
    expect(regions[0]).toHaveAttribute("aria-live", "polite");
  });
});
