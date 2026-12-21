import { afterEach, describe, expect, it } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { DiagnosticsPage } from "./DiagnosticsPage";
import { useHelpStore } from "@/stores/helpStore";
import { getTopicForScreen } from "@/manual";

// Flushes the rejected IPC promises the mounted pages fire when rendering outside a Tauri
// webview, so later assertions don't trip React's act() warning.
async function flushIpc() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/diagnostics/:section" element={<DiagnosticsPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("DiagnosticsPage", () => {
  afterEach(() => {
    useHelpStore.getState().close();
  });

  it("mounts the Connection status tab at /diagnostics/status", async () => {
    renderAt("/diagnostics/status");
    await flushIpc();

    expect(screen.getByText("연결 끊김")).toBeInTheDocument();
  });

  it("mounts the Serial Monitor page at /diagnostics/serial", async () => {
    renderAt("/diagnostics/serial");
    await flushIpc();

    expect(screen.getByRole("tablist", { name: "시리얼 모니터" })).toBeInTheDocument();
  });

  it("mounts the Server Monitor page at /diagnostics/server", async () => {
    renderAt("/diagnostics/server");
    await flushIpc();

    expect(screen.getByRole("heading", { name: "트래픽 카운터" })).toBeInTheDocument();
  });

  it("mounts 조작 이력 at /diagnostics/history, with no help button (the manual has no topic)", async () => {
    renderAt("/diagnostics/history");
    await flushIpc();

    expect(screen.getByRole("link", { name: "조작 이력" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("button", { name: "새로고침" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "도움말" })).not.toBeInTheDocument();
  });

  it("redirects an unknown section to /diagnostics/status", async () => {
    renderAt("/diagnostics/bogus");
    await flushIpc();

    expect(screen.getByText("연결 끊김")).toBeInTheDocument();
  });

  it("renders the 고급 fold under every tab", async () => {
    renderAt("/diagnostics/serial");
    await flushIpc();

    expect(screen.getByRole("button", { name: "고급" })).toBeInTheDocument();
  });

  it("collapses 고급 independently when switching tabs (not a shared instance)", async () => {
    renderAt("/diagnostics/status");
    await flushIpc();

    fireEvent.click(screen.getByRole("button", { name: "고급" }));
    expect(screen.getByRole("button", { name: "고급" })).toHaveAttribute("aria-expanded", "true");

    fireEvent.click(screen.getByRole("link", { name: "서버 트래픽" }));
    await flushIpc();

    expect(screen.getByRole("button", { name: "고급" })).toHaveAttribute("aria-expanded", "false");
  });

  it("marks only the current section's tab as aria-current", async () => {
    renderAt("/diagnostics/server");
    await flushIpc();

    expect(screen.getByRole("link", { name: "서버 트래픽" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.getByRole("link", { name: "시리얼 모니터" })).not.toHaveAttribute(
      "aria-current",
    );
  });

  it("renders a 도움말 button that opens help for the active section", async () => {
    renderAt("/diagnostics/serial");
    await flushIpc();

    fireEvent.click(screen.getByRole("button", { name: "도움말" }));

    expect(useHelpStore.getState().topicId).toBe(getTopicForScreen("ko", "diagnostics/serial")?.id);
  });
});
