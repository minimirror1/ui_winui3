import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { ROUTER_FUTURE } from "@/routerFuture";
import { useOperatingHoursStore } from "@/stores/operatingHoursStore";
import { AppShell } from "./AppShell";

const close = vi.fn();

vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ minimize: vi.fn(), toggleMaximize: vi.fn(), close }),
}));
vi.mock("@/ipc/app", () => ({ getAppVersion: vi.fn().mockResolvedValue("1.2.3") }));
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
vi.mock("./SidebarTrafficIndicators", () => ({ SidebarTrafficIndicators: () => null }));
vi.mock("@/routes/dashboard/useTimeSyncEvents", () => ({ useTimeSyncEvents: () => undefined }));

function Where() {
  return <p data-testid="where">{useLocation().pathname}</p>;
}

async function renderShell() {
  render(
    <MemoryRouter future={ROUTER_FUTURE} initialEntries={["/setup/hours"]}>
      <Routes>
        <Route element={<AppShell />}>
          <Route path="*" element={<Where />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
  // Lets the title bar's version IPC settle, so the release-notes button reads "v1.2.3".
  await act(async () => {
    await Promise.resolve();
  });
}

/** An operating-hours row edited and not pushed — what leaving the page would throw away. */
function editMonday() {
  useOperatingHoursStore.setState((state) => ({
    serverDays: state.serverDays.map((day) => (day.dayKey === "MON" ? { ...day, openMinutes: day.openMinutes + 30 } : day)),
  }));
}

/**
 * q10-c8-4 (N-7) — the title bar's release-notes and manual buttons, and its close button, go through the shell's
 * leave guard: over unpushed operating-hours edits they ask first, like the sidebar links.
 */
describe("AppShell — title-bar buttons ask before dropping operating-hours edits (q10-c8-4)", () => {
  beforeEach(() => {
    useOperatingHoursStore.getState().reset();
    close.mockReset();
  });

  it.each([
    ["release notes", /^v1\.2\.3$/, "/release-notes"],
    ["manual", /^매뉴얼$/, "/manual"],
  ])("%s with edited rows opens the leave dialog; 취소 stays, 이동 goes", async (_name, buttonName, target) => {
    await renderShell();
    editMonday();

    fireEvent.click(await screen.findByRole("button", { name: buttonName }));

    const dialog = screen.getByRole("dialog", { name: "저장하지 않은 변경이 있어요" });
    expect(screen.getByTestId("where")).toHaveTextContent("/setup/hours");
    fireEvent.click(within(dialog).getByRole("button", { name: "취소" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByTestId("where")).toHaveTextContent("/setup/hours");

    fireEvent.click(screen.getByRole("button", { name: buttonName }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "이동" }));
    expect(screen.getByTestId("where")).toHaveTextContent(target);
  });

  it("navigates at once with nothing edited", async () => {
    await renderShell();

    fireEvent.click(await screen.findByRole("button", { name: /^v1\.2\.3$/ }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByTestId("where")).toHaveTextContent("/release-notes");
  });

  it("asks before the close button closes the window over edits", async () => {
    await renderShell();
    editMonday();

    fireEvent.click(screen.getByRole("button", { name: "닫기" }));
    expect(close).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "이동" }));

    expect(close).toHaveBeenCalledTimes(1);
  });
});
