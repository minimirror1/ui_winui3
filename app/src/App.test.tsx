import { describe, expect, it } from "vitest";
import { act, render, screen, fireEvent } from "@testing-library/react";
import App from "./App";

// Flushes the rejected IPC promises (`getAppVersion`, `getAppSettings`, ...) that fire when
// rendering outside a Tauri webview, so later assertions don't trip React's act() warning.
async function flushIpc() {
  await act(async () => {
    await Promise.resolve();
  });
}

describe("App shell routing", () => {
  it("redirects to the dashboard by default and renders the sidebar nav", async () => {
    render(<App />);
    await flushIpc();

    expect(screen.getByText("Dashboard (Phase 5+)")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /대시보드/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /설정/ })).toBeInTheDocument();
  });

  it("navigates to the settings route via the sidebar", async () => {
    render(<App />);
    await flushIpc();

    fireEvent.click(screen.getByRole("link", { name: "설정" }));

    expect(screen.getByText("연결 설정")).toBeInTheDocument();
    await flushIpc();
  });
});
