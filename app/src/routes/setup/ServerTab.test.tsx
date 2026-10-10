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
    expect(screen.getByText("로컬 PC 설정")).toBeInTheDocument();
    expect(screen.getByText("오브제 매핑")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "저장" })).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "서버 연결 테스트는 진단 › 연결 상태에서 실행합니다" }),
    ).toHaveAttribute("href", "/diagnostics/status");

    // Flushes the rejected hydrate() IPC calls (no Tauri backend in tests).
    await act(async () => {
      await Promise.resolve();
    });
  });

  it("shows the friendly PC-sync status message with the raw detail in a title tooltip", async () => {
    useBackendSettingsStore.setState({
      localStatusMessage:
        "저장했지만 PC metadata 보고에 실패했습니다. 인증에 실패했습니다. API 키 또는 Bearer 토큰을 확인하세요.",
      localStatusDetail: '{"errorCode":"UNAUTHORIZED","message":"missing bearer token"}',
    });

    render(
      <MemoryRouter>
        <ServerTab />
      </MemoryRouter>,
    );

    const status = screen.getByText(
      "저장했지만 PC metadata 보고에 실패했습니다. 인증에 실패했습니다. API 키 또는 Bearer 토큰을 확인하세요.",
    );
    expect(status).toHaveAttribute("title", '{"errorCode":"UNAUTHORIZED","message":"missing bearer token"}');

    await act(async () => {
      await Promise.resolve();
    });
  });
});
