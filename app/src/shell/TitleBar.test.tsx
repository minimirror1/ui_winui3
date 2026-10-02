import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { TitleBar } from "./TitleBar";

const getAppVersion = vi.fn();
const minimize = vi.fn();
const toggleMaximize = vi.fn();
const close = vi.fn();

vi.mock("@/ipc/app", () => ({
  getAppVersion: (...args: unknown[]) => getAppVersion(...args),
}));

vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ minimize, toggleMaximize, close }),
}));

/** Flushes the resolved/rejected `app_version` IPC call. */
async function flushIpc() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

function renderTitleBar() {
  return render(
    <MemoryRouter>
      <TitleBar />
    </MemoryRouter>,
  );
}

describe("TitleBar", () => {
  beforeEach(() => {
    getAppVersion.mockReset().mockResolvedValue("1.1.17");
    minimize.mockReset();
    toggleMaximize.mockReset();
    close.mockReset();
  });

  afterEach(() => {
    getAppVersion.mockReset();
  });

  it("styles the Close button hover with --titlebar-close-hover, not hover:bg-red-500", async () => {
    renderTitleBar();
    await flushIpc();

    const closeButton = screen.getByRole("button", { name: "Close" });
    expect(closeButton.className).toContain("titlebar-close-hover");
    expect(closeButton.className).not.toContain("bg-red-500");
  });

  it("calls the Tauri close IPC when the Close button is clicked", async () => {
    renderTitleBar();
    await flushIpc();

    fireEvent.click(screen.getByRole("button", { name: "Close" }));

    expect(close).toHaveBeenCalledTimes(1);
  });
});
