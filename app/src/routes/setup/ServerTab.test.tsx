import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { backendSettingsInitialState, useBackendSettingsStore } from "@/stores/backendSettingsStore";
import { ServerTab } from "./ServerTab";

vi.mock("@/ipc/backend", () => ({
  backendGetSettings: vi.fn().mockRejectedValue(new Error("no tauri backend")),
  backendSaveSettings: vi.fn(),
  backendGetStoreList: vi.fn(),
  backendGetStoreDetail: vi.fn(),
  backendCompare: vi.fn(),
  apiKeyGetPresence: vi.fn().mockRejectedValue(new Error("no tauri backend")),
  apiKeySet: vi.fn(),
  backendConnectionTest: vi.fn(),
  backendConnectionTestCancel: vi.fn(),
}));

describe("ServerTab", () => {
  beforeEach(() => {
    useBackendSettingsStore.setState(backendSettingsInitialState);
  });

  it("composes the server, connection, local, and mapping sections", async () => {
    render(
      <MemoryRouter>
        <ServerTab />
      </MemoryRouter>,
    );

    expect(screen.getByText("서버 선택")).toBeInTheDocument();
    expect(screen.getByText("서버 접속 정보")).toBeInTheDocument();
    expect(screen.getByText("서버 연결 테스트")).toBeInTheDocument();
    expect(screen.getByText("로컬 PC 설정")).toBeInTheDocument();
    expect(screen.getByText("오브제 매핑")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "저장" })).toBeInTheDocument();

    // Flushes the rejected hydrate() IPC calls (no Tauri backend in tests).
    await act(async () => {
      await Promise.resolve();
    });
  });
});
