import { afterEach, describe, expect, it } from "vitest";
import { act, render, screen, fireEvent, within } from "@testing-library/react";
import App from "./App";

// Flushes the rejected IPC promises (`getAppVersion`, `getAppSettings`, ...) that fire when
// rendering outside a Tauri webview, so later assertions don't trip React's act() warning.
async function flushIpc() {
  await act(async () => {
    await Promise.resolve();
  });
}

describe("App shell routing", () => {
  // `HashRouter` reads/writes the real `window.location.hash` — reset it so one test's route
  // never leaks into the next.
  afterEach(() => {
    window.location.hash = "";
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

    const sidebar = screen.getByRole("navigation");
    expect(within(sidebar).queryByRole("button")).not.toBeInTheDocument();
  });

  it("redirects #/settings/backend to #/setup/server", async () => {
    window.location.hash = "#/settings/backend";
    render(<App />);
    await flushIpc();

    expect(window.location.hash).toBe("#/setup/server");
    expect(screen.getByText("서버 선택")).toBeInTheDocument();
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
});
