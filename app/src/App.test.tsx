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

    expect(screen.getByText("장치 목록")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /대시보드/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "설정" })).toBeInTheDocument();
  });

  it("navigates to the settings route via the sidebar", async () => {
    render(<App />);
    await flushIpc();

    fireEvent.click(screen.getByRole("link", { name: "설정" }));

    expect(screen.getByText("연결 설정")).toBeInTheDocument();
    await flushIpc();
  });

  it("shows the three nav groups", async () => {
    render(<App />);
    await flushIpc();

    expect(screen.getByText("운영")).toBeInTheDocument();
    expect(screen.getByText("진단")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "설정" })).toBeInTheDocument();
    expect(screen.getAllByText("설정").length).toBeGreaterThanOrEqual(2);
  });

  it("highlights only 매장·서버 설정 at /settings/backend", async () => {
    render(<App />);
    await flushIpc();

    fireEvent.click(screen.getByRole("link", { name: "매장·서버 설정" }));
    await flushIpc();

    expect(screen.getByRole("link", { name: "매장·서버 설정" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.getByRole("link", { name: "설정" })).not.toHaveAttribute("aria-current");
  });
});
