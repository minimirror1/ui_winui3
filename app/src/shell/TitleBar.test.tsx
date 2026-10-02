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

  it("styles the Minimize button hover with --titlebar-caption-hover, not hover:bg-black/10", async () => {
    renderTitleBar();
    await flushIpc();

    const minimizeButton = screen.getByRole("button", { name: "Minimize" });
    expect(minimizeButton.className).toContain("titlebar-caption-hover");
    expect(minimizeButton.className).not.toContain("bg-black/10");
  });

  it("styles the Maximize button hover with --titlebar-caption-hover, not hover:bg-black/10", async () => {
    renderTitleBar();
    await flushIpc();

    const maximizeButton = screen.getByRole("button", { name: "Maximize" });
    expect(maximizeButton.className).toContain("titlebar-caption-hover");
    expect(maximizeButton.className).not.toContain("bg-black/10");
  });

  it("calls the Tauri minimize/toggleMaximize IPC when Minimize/Maximize are clicked", async () => {
    renderTitleBar();
    await flushIpc();

    fireEvent.click(screen.getByRole("button", { name: "Minimize" }));
    fireEvent.click(screen.getByRole("button", { name: "Maximize" }));

    expect(minimize).toHaveBeenCalledTimes(1);
    expect(toggleMaximize).toHaveBeenCalledTimes(1);
  });
});
