import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { savedDevicesInitialState, useSavedDevicesStore } from "@/stores/savedDevicesStore";
import { ConnectionTab } from "./ConnectionTab";

vi.mock("@/ipc/settings", () => ({
  getAppSettings: vi.fn().mockRejectedValue(new Error("no tauri backend")),
  settingsPatch: vi.fn(),
  pingPayloadPreview: vi.fn(),
  settingsOpenFile: vi.fn(),
  settingsOpenFolder: vi.fn(),
  setLastPortAutoConnect: vi.fn(),
}));

vi.mock("@/ipc/diagnostics", () => ({
  trafficDemoSetEnabled: vi.fn(),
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

  it("저장 목록 편집 opens the saved devices editor", async () => {
    render(<ConnectionTab />);
    await screen.findByText(/2대/);

    fireEvent.click(screen.getByRole("button", { name: "저장 목록 편집" }));

    expect(screen.getByText("저장 장치 목록 편집")).toBeInTheDocument();
  });
});
