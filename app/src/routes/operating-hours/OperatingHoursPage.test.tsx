import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { useOperatingHoursStore } from "@/stores/operatingHoursStore";
import OperatingHoursRoute from "./index";

vi.mock("@/ipc/operatingHours", () => ({
  opsLoadFromServer: vi.fn().mockRejectedValue(new Error("no tauri backend")),
  opsPushToServer: vi.fn(),
  deviceGetOperatingHours: vi.fn().mockRejectedValue(new Error("no tauri backend")),
  opsSendToDevice: vi.fn(),
  opsSendToDeviceRange: vi.fn(),
  opsCompareDevice: vi.fn(),
  opsCompareDeviceRange: vi.fn(),
}));

vi.mock("@/ipc/settings", () => ({
  getAppSettings: vi.fn().mockRejectedValue(new Error("no tauri backend")),
}));

vi.mock("@/ipc/backend", () => ({
  backendGetSettings: vi.fn().mockRejectedValue(new Error("no tauri backend")),
}));

describe("Operating Hours — page composition", () => {
  beforeEach(() => {
    useOperatingHoursStore.getState().reset();
  });

  it("composes the server pane and device pane under one title", async () => {
    render(<OperatingHoursRoute />);

    expect(screen.getByText("운영시간 동기화")).toBeInTheDocument();
    expect(screen.getByText("서버 마스터 스케줄")).toBeInTheDocument();
    expect(screen.getByText("장치 저장 스케줄")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /서버에서 불러오기$/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /서버로 전송$/ })).toBeInTheDocument();

    // Every day row renders once in each pane.
    expect(screen.getAllByText("월")).toHaveLength(2);
    expect(screen.getAllByText("일")).toHaveLength(2);

    // Flushes the rejected hydrate()/loadFromServer() IPC calls (no Tauri backend in tests).
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
  });

  it("does not render a header back button (BLOCKED row — intentionally omitted)", async () => {
    render(<OperatingHoursRoute />);

    expect(screen.queryByRole("button", { name: /뒤로/ })).not.toBeInTheDocument();

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
  });
});
