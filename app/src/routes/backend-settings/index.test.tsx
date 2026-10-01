import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { backendSettingsInitialState, useBackendSettingsStore } from "@/stores/backendSettingsStore";
import BackendSettingsRoute from "./index";

vi.mock("@/ipc/backend", () => ({
  backendGetSettings: vi.fn().mockRejectedValue(new Error("no tauri backend")),
  backendSaveSettings: vi.fn(),
  backendGetStoreList: vi.fn(),
  backendGetStoreDetail: vi.fn(),
  backendCompare: vi.fn(),
  apiKeyGetPresence: vi.fn().mockRejectedValue(new Error("no tauri backend")),
  apiKeySet: vi.fn(),
}));

describe("Backend Settings — page composition", () => {
  beforeEach(() => {
    useBackendSettingsStore.setState(backendSettingsInitialState);
  });

  it("composes the server, connection, local, and mapping sections under one title", async () => {
    render(<BackendSettingsRoute />);

    expect(screen.getByText("백엔드 설정")).toBeInTheDocument();
    expect(screen.getByText("서버 선택")).toBeInTheDocument();
    expect(screen.getByText("서버 접속 정보")).toBeInTheDocument();
    expect(screen.getByText("로컬 PC 설정")).toBeInTheDocument();
    expect(screen.getByText("오브제 매핑")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "저장" })).toBeInTheDocument();

    // Flushes the rejected hydrate() IPC calls (no Tauri backend in tests).
    await act(async () => {
      await Promise.resolve();
    });
  });
});
