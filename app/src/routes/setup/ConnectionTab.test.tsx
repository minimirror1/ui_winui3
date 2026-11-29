import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { savedDevicesInitialState, useSavedDevicesStore } from "@/stores/savedDevicesStore";
import { formatDateTime } from "@/lib/format";
import { ConnectionTab } from "./ConnectionTab";

vi.mock("@/ipc/settings", () => ({
  getAppSettings: vi.fn().mockRejectedValue(new Error("no tauri backend")),
  settingsPatch: vi.fn(),
  setLastPortAutoConnect: vi.fn(),
}));

vi.mock("@/ipc/savedDevices", () => ({
  savedDevicesLoad: vi.fn().mockResolvedValue({
    version: 1,
    savedAt: "2026-10-09T03:12:45Z",
    devices: [
      { id: 1, name: "Device 1", note: null },
      { id: 2, name: "Device 2", note: null },
    ],
  }),
  savedDevicesSave: vi.fn(),
  savedDevicesClear: vi.fn(),
  savedDevicesOpenFile: vi.fn(),
}));

describe("ConnectionTab", () => {
  beforeEach(() => {
    useSavedDevicesStore.setState(savedDevicesInitialState);
  });

  it("shows the saved list count once the store loads", async () => {
    render(<ConnectionTab />);

    expect(await screen.findByText(/2대/)).toBeInTheDocument();
  });

  it("shows the saved-at stamp as a localized 24-hour date-time, not the raw ISO text", async () => {
    render(<ConnectionTab />);

    const line = await screen.findByText(/2대/);
    expect(line).toHaveTextContent(`저장 시각 ${formatDateTime(Date.parse("2026-10-09T03:12:45Z"), "ko")}`);
    expect(line.textContent).not.toMatch(/2026-10-09|T03/);
  });

  it("저장 목록 편집 opens the saved devices editor", async () => {
    render(<ConnectionTab />);
    await screen.findByText(/2대/);

    fireEvent.click(screen.getByRole("button", { name: "저장 목록 편집" }));

    expect(screen.getByText("저장 장치 목록 편집")).toBeInTheDocument();
  });
});
