import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { ROUTER_FUTURE } from "@/routerFuture";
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
  backendConnectionTestQuiet: vi.fn().mockReturnValue(new Promise(() => {})),
}));

function LocationProbe() {
  const location = useLocation();
  return <output aria-label="path">{location.pathname + location.search}</output>;
}

function renderAt(path: string) {
  return render(
    <MemoryRouter future={ROUTER_FUTURE} initialEntries={[path]}>
      <ServerTab />
      <LocationProbe />
    </MemoryRouter>,
  );
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe("ServerTab", () => {
  beforeEach(() => {
    localStorage.clear();
    useBackendSettingsStore.setState(backendSettingsInitialState);
  });

  it("leads with the registration status card; the old panels sit folded under 고급 설정", async () => {
    renderAt("/setup/server");
    await flush();

    expect(screen.getByText("아직 매장 서버에 연결되지 않았어요")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "매장 서버 연결 시작" })).toBeInTheDocument();
    expect(screen.getByText("오브제 매핑")).toBeInTheDocument();
    // Nothing registered yet → nothing to fix.
    expect(screen.queryByRole("button", { name: "장치 연결 고치기" })).not.toBeInTheDocument();
    // Folded by default — the cascade, connection info and the old 저장 are not mounted.
    expect(screen.queryByText("서버 선택")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "저장" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "고급 설정 (지원 담당자용)" }));

    expect(screen.getByText("서버 선택")).toBeInTheDocument();
    expect(screen.getByText("서버 접속 정보")).toBeInTheDocument();
    expect(screen.getByText("로컬 PC 설정")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "저장" })).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "서버 연결 테스트는 진단 › 연결 상태에서 실행해요" }),
    ).toHaveAttribute("href", "/diagnostics/status");
    expect(screen.getByText("직접 바꾸면 서버 연결이 끊길 수 있어요. 보통은 위의 '등록 수정'을 쓰세요.")).toBeInTheDocument();
  });

  it("registered: exactly one 장치 연결 고치기 on the page, opening the devices-only wizard", async () => {
    useBackendSettingsStore.setState({ storeId: "s1", pcId: "p1", serverObjects: [{ objectId: "o1", objectName: "Arm" }] });
    renderAt("/setup/server");
    await flush();

    const buttons = screen.getAllByRole("button", { name: "장치 연결 고치기" });
    expect(buttons).toHaveLength(1);
    fireEvent.click(buttons[0]);
    expect(screen.getByLabelText("path")).toHaveTextContent("/setup/server/connect?step=devices");
  });

  it("shows the friendly PC-sync status message with the raw detail in a title tooltip", async () => {
    useBackendSettingsStore.setState({
      localStatusMessage: {
        key: "BackendSettings_Status_SavedPcSyncFailed",
        params: { reasonKey: "ServerError_Unauthorized" },
        detail: '{"errorCode":"UNAUTHORIZED","message":"missing bearer token"}',
      },
    });

    renderAt("/setup/server");
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "고급 설정 (지원 담당자용)" }));

    const status = screen.getByText(
      "저장했지만 PC 정보를 서버에 보고하지 못했어요. 인증에 실패했어요. API 키 또는 Bearer 토큰을 확인하세요.",
    );
    expect(status).toHaveAttribute("title", '{"errorCode":"UNAUTHORIZED","message":"missing bearer token"}');
  });

  it("renders the setup wizard instead at /setup/server/connect", async () => {
    renderAt("/setup/server/connect");

    expect(await screen.findByRole("heading", { name: "이 PC를 매장 서버에 연결해요" })).toBeInTheDocument();
    expect(screen.queryByText("아직 매장 서버에 연결되지 않았어요")).not.toBeInTheDocument();
  });
});
