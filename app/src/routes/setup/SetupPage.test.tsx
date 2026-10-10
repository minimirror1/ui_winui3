import { describe, expect, it } from "vitest";
import { act, render, screen } from "@testing-library/react";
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
  it("mounts the Settings page at /setup/connection", async () => {
    renderAt("/setup/connection");
    await flushIpc();

    expect(screen.getByText("연결 설정")).toBeInTheDocument();
  });

  it("mounts the Backend Settings page at /setup/server", async () => {
    renderAt("/setup/server");
    await flushIpc();

    expect(screen.getByText("서버 선택")).toBeInTheDocument();
  });

  it("mounts the Operating Hours page at /setup/hours", async () => {
    renderAt("/setup/hours");
    await flushIpc();

    expect(screen.getByText("운영시간 동기화")).toBeInTheDocument();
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
