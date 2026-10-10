import { describe, expect, it } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { SetupPage } from "./SetupPage";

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
  it("mounts the Connection tab at /setup/connection, with 고급 collapsed", async () => {
    renderAt("/setup/connection");
    await flushIpc();

    expect(screen.getByText("연결 설정")).toBeInTheDocument();
    expect(screen.getByText("고급")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "설정파일 폴더 열기" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "고급" }));

    expect(screen.getByRole("button", { name: "설정파일 폴더 열기" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "설정파일 열기" })).toBeInTheDocument();

    await flushIpc();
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

    expect(screen.getByRole("link", { name: "매장·서버" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.getByRole("link", { name: "연결" })).not.toHaveAttribute("aria-current");
  });
});
