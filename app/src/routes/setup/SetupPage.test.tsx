import { afterEach, describe, expect, it } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { SetupPage } from "./SetupPage";
import { useHelpStore } from "@/stores/helpStore";
import { getTopicForScreen } from "@/manual";

// Flushes the rejected IPC promises the mounted pages fire when rendering outside a Tauri
// webview, so later assertions don't trip React's act() warning.
async function flushIpc() {
  await act(async () => {
    await Promise.resolve();
  });
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/setup/:section" element={<SetupPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("SetupPage", () => {
  afterEach(() => {
    useHelpStore.getState().close();
  });

  it("mounts the Connection tab at /setup/connection", async () => {
    renderAt("/setup/connection");
    await flushIpc();

    expect(screen.getByText("연결 설정")).toBeInTheDocument();
    // The 고급 fold moved to the Diagnostics page (§A3) — no longer duplicated here.
    expect(screen.queryByRole("button", { name: "고급" })).not.toBeInTheDocument();
  });

  it("mounts the Server tab at /setup/server", async () => {
    renderAt("/setup/server");
    await flushIpc();

    expect(screen.getByText("서버 선택")).toBeInTheDocument();
  });

  it("mounts the Hours tab at /setup/hours", async () => {
    renderAt("/setup/hours");
    await flushIpc();

    expect(screen.getByText("서버 마스터 스케줄")).toBeInTheDocument();
    expect(screen.getByText("장치 저장 스케줄")).toBeInTheDocument();
  });

  it("mounts the App tab at /setup/app", async () => {
    renderAt("/setup/app");
    await flushIpc();

    expect(screen.getByText("앱 설정")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "릴리즈 노트 · 업데이트 확인" })).toBeInTheDocument();
  });

  it("redirects an unknown section to /setup/connection", async () => {
    renderAt("/setup/bogus");
    await flushIpc();

    expect(screen.getByText("연결 설정")).toBeInTheDocument();
  });

  it("marks only the current section's tab as aria-current", async () => {
    renderAt("/setup/server");
    await flushIpc();

    expect(screen.getByRole("link", { name: "매장/서버" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.getByRole("link", { name: "연결" })).not.toHaveAttribute("aria-current");
  });

  it("renders a 도움말 button that opens help for the active section", async () => {
    renderAt("/setup/server");
    await flushIpc();

    fireEvent.click(screen.getByRole("button", { name: "도움말" }));

    expect(useHelpStore.getState().topicId).toBe(getTopicForScreen("ko", "setup/server")?.id);
  });
});
