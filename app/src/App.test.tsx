import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { appFrontendReady } from "@/ipc/updater";
import App from "./App";

// Only the ready signal is stubbed; the rest of the updater ipc rejects outside a Tauri webview
// like every other command here.
vi.mock("@/ipc/updater", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/ipc/updater")>()),
  appFrontendReady: vi.fn(() => Promise.resolve()),
}));

// Flushes the rejected IPC promises (`getAppVersion`, `getAppSettings`, ...) that fire when
// rendering outside a Tauri webview, so later assertions don't trip React's act() warning.
async function flushIpc() {
  await act(async () => {
    await Promise.resolve();
  });
}

describe("App shell routing", () => {
  beforeEach(() => {
    vi.mocked(appFrontendReady).mockClear();
  });

  // `HashRouter` reads/writes the real `window.location.hash` — reset it so one test's route
  // never leaks into the next.
  afterEach(() => {
    window.location.hash = "";
  });

  it("tells the backend the frontend is ready exactly once, even under StrictMode", async () => {
    render(
      <StrictMode>
        <App />
      </StrictMode>,
    );
    await flushIpc();

    expect(appFrontendReady).toHaveBeenCalledTimes(1);
  });

  it("redirects to the dashboard by default and renders the sidebar nav", async () => {
    render(<App />);
    await flushIpc();

    expect(screen.getByRole("heading", { name: "현황" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /현황/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "설정" })).toBeInTheDocument();
  });

  it("navigates to the setup route via the sidebar", async () => {
    render(<App />);
    await flushIpc();

    fireEvent.click(screen.getByRole("link", { name: "설정" }));
    await flushIpc();

    expect(screen.getByText("연결 설정")).toBeInTheDocument();
  });

  it("shows the three sidebar links", async () => {
    render(<App />);
    await flushIpc();

    expect(screen.getByRole("link", { name: "현황" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "설정" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "진단" })).toBeInTheDocument();
  });

  it("no longer renders a plug/connect button in the sidebar (§A4 — the status chips moved to the title bar)", async () => {
    render(<App />);
    await flushIpc();

    // Only the two traffic rows pinned to the sidebar's bottom are buttons there.
    const sidebar = screen.getByRole("navigation");
    expect(within(sidebar).getAllByRole("button").map((button) => button.getAttribute("aria-label"))).toEqual([
      "시리얼 송수신 — 진단 › 시리얼 모니터 열기",
      "서버 송수신 (오프라인) — 진단 › 연결 상태 열기",
    ]);
  });

  it("opens the serial monitor and the connection status from the sidebar traffic rows", async () => {
    render(<App />);
    await flushIpc();
    const sidebar = screen.getByRole("navigation");

    fireEvent.click(within(sidebar).getByRole("button", { name: /^시리얼/ }));
    await flushIpc();
    expect(window.location.hash).toBe("#/diagnostics/serial");

    fireEvent.click(within(sidebar).getByRole("button", { name: /^서버/ }));
    await flushIpc();
    expect(window.location.hash).toBe("#/diagnostics/status");
  });

  it("redirects #/settings/backend to #/setup/server", async () => {
    window.location.hash = "#/settings/backend";
    render(<App />);
    await flushIpc();

    expect(window.location.hash).toBe("#/setup/server");
    expect(await screen.findByText("아직 매장 서버에 연결되지 않았습니다")).toBeInTheDocument();
  });

  it("redirects #/serial-monitor to #/diagnostics/serial", async () => {
    window.location.hash = "#/serial-monitor";
    render(<App />);
    await flushIpc();

    expect(window.location.hash).toBe("#/diagnostics/serial");
  });

  it("still renders the detached serial monitor window route without the sidebar at #/serial-monitor/window", async () => {
    window.location.hash = "#/serial-monitor/window";
    render(<App />);
    await flushIpc();

    expect(screen.getByRole("tablist", { name: "시리얼 모니터" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "현황" })).not.toBeInTheDocument();
  });

  it("redirects a hash that matches no route to the dashboard instead of rendering nothing", async () => {
    window.location.hash = "#/장치에-보내기";
    render(<App />);
    await flushIpc();

    expect(window.location.hash).toBe("#/dashboard");
    expect(screen.getByRole("heading", { name: "현황" })).toBeInTheDocument();
  });

  it("a same-page link in a manual topic scrolls in place and keeps the app on screen", async () => {
    Element.prototype.scrollIntoView = vi.fn();
    window.location.hash = "#/manual/server-setup";
    render(<App />);
    await flushIpc();

    fireEvent.click(document.querySelector<HTMLAnchorElement>('.manual-prose a[href="#api-키"]')!);
    await flushIpc();

    expect(window.location.hash).toBe("#/manual/server-setup");
    expect(screen.getByRole("link", { name: "현황" })).toBeInTheDocument();
    expect(document.querySelector(".manual-prose")).not.toBeNull();
  });

  it("the operating-hours NOTE's link to the send section keeps the app on screen", async () => {
    Element.prototype.scrollIntoView = vi.fn();
    window.location.hash = "#/manual/operating-hours";
    render(<App />);
    await flushIpc();

    fireEvent.click(screen.getByRole("link", { name: "장치에 보내기" }));
    await flushIpc();

    expect(decodeURIComponent(window.location.hash)).toBe("#/manual/operating-hours?h=장치에-보내기");
    expect(screen.getByRole("link", { name: "현황" })).toBeInTheDocument();
    expect(document.getElementById("장치에-보내기")).not.toBeNull();
  });

  it("only one sidebar link is current at /setup/server", async () => {
    window.location.hash = "#/setup/server";
    render(<App />);
    await flushIpc();

    expect(screen.getByRole("link", { name: "설정" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "현황" })).not.toHaveAttribute("aria-current");
    expect(screen.getByRole("link", { name: "진단" })).not.toHaveAttribute("aria-current");
  });

  it("highlights 현황 on a device detail route, and only 현황", async () => {
    window.location.hash = "#/devices/7";
    render(<App />);
    await flushIpc();

    expect(screen.getByRole("link", { name: "현황" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "설정" })).not.toHaveAttribute("aria-current");
    expect(screen.getByRole("link", { name: "진단" })).not.toHaveAttribute("aria-current");
  });

  // Spec R3 (N5): a sidebar link leaves the operating-hours page, which drops edits never pushed.
  it("asks before a sidebar link drops unsaved operating-hours edits: 취소 stays, 이동 leaves", async () => {
    window.location.hash = "#/setup/hours";
    render(<App />);
    await flushIpc();
    await waitFor(() => expect(screen.getByLabelText("월 오픈")).toBeEnabled());

    fireEvent.change(screen.getByLabelText("월 오픈"), { target: { value: "10:30" } });
    fireEvent.click(screen.getByRole("link", { name: "진단" }));

    const dialog = screen.getByRole("dialog", { name: "저장하지 않은 변경이 있습니다" });
    fireEvent.click(within(dialog).getByRole("button", { name: "취소" }));
    expect(window.location.hash).toBe("#/setup/hours");
    expect(screen.getByLabelText("월 오픈")).toHaveValue("10:30");

    fireEvent.click(screen.getByRole("link", { name: "진단" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "이동" }));
    await flushIpc();

    expect(window.location.hash).toMatch(/^#\/diagnostics/);
  });

  it("asks before a sidebar traffic row drops unsaved operating-hours edits: 취소 stays, 이동 leaves", async () => {
    window.location.hash = "#/setup/hours";
    render(<App />);
    await flushIpc();
    await waitFor(() => expect(screen.getByLabelText("월 오픈")).toBeEnabled());

    fireEvent.change(screen.getByLabelText("월 오픈"), { target: { value: "10:30" } });
    fireEvent.click(screen.getByRole("button", { name: /^시리얼 송수신/ }));

    const dialog = screen.getByRole("dialog", { name: "저장하지 않은 변경이 있습니다" });
    fireEvent.click(within(dialog).getByRole("button", { name: "취소" }));
    expect(window.location.hash).toBe("#/setup/hours");
    expect(screen.getByLabelText("월 오픈")).toHaveValue("10:30");

    fireEvent.click(screen.getByRole("button", { name: /^서버 송수신/ }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "이동" }));
    await flushIpc();

    expect(window.location.hash).toBe("#/diagnostics/status");
  });

  it("follows a sidebar link at once with nothing unsaved", async () => {
    window.location.hash = "#/setup/hours";
    render(<App />);
    await flushIpc();

    fireEvent.click(screen.getByRole("link", { name: "현황" }));
    await flushIpc();

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "현황" })).toBeInTheDocument();
  });
});
