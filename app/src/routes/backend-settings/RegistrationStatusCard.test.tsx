import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { ROUTER_FUTURE } from "@/routerFuture";
import { backendSaveSettings } from "@/ipc/backend";
import type { BackendSettingsDto } from "@/ipc/BackendSettingsDto";
import { backendSettingsInitialState, useBackendSettingsStore } from "@/stores/backendSettingsStore";
import { useServerMonitorStore } from "@/stores/serverMonitorStore";
import { RegistrationStatusCard } from "./RegistrationStatusCard";
import { relativeTime } from "./ServerWizard/format";
import { initialState } from "./ServerWizard/machine";
import { serialize, STORAGE_KEY } from "./ServerWizard/persistence";

vi.mock("@/ipc/backend", () => ({
  backendGetSettings: vi.fn(),
  backendSaveSettings: vi.fn(),
  apiKeyGetPresence: vi.fn(),
  apiKeySet: vi.fn(),
}));

const save = vi.mocked(backendSaveSettings);

function LocationProbe() {
  const location = useLocation();
  return <output aria-label="path">{location.pathname + location.search}</output>;
}

function renderCard() {
  return render(
    <MemoryRouter future={ROUTER_FUTURE} initialEntries={["/setup/server"]}>
      <Routes>
        <Route path="*" element={<RegistrationStatusCard />} />
      </Routes>
      <LocationProbe />
    </MemoryRouter>,
  );
}

const registered = {
  storeId: "s1",
  storeName: "Dosan",
  storeCountryCode: "KR",
  pcId: "p1",
  pcName: "Counter",
  baseUrl: "https://robot-monitor-api.innergm.com",
  apiKeyPresent: true,
  serverObjects: [{ objectId: "o1", objectName: "Arm" }],
  deviceObjectMappings: [
    { deviceId: 1, objectId: "o1" },
    { deviceId: 2, objectId: "gone" },
  ],
};

describe("RegistrationStatusCard", () => {
  beforeEach(() => {
    localStorage.clear();
    save.mockReset();
    useBackendSettingsStore.setState(backendSettingsInitialState);
    useServerMonitorStore.setState({
      status: { ...useServerMonitorStore.getState().status, lastSuccessAt: null, lastFailureAt: null },
    });
  });

  it("unregistered: one big button into the wizard", () => {
    renderCard();

    expect(screen.getByRole("heading", { name: "아직 매장 서버에 연결되지 않았어요" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "매장 서버 연결 시작" }));
    expect(screen.getByLabelText("path")).toHaveTextContent("/setup/server/connect");
    expect(screen.queryByRole("button", { name: "장치 연결 고치기" })).not.toBeInTheDocument();
  });

  it("with saved progress: 이어서 하기 and 처음부터 (which clears it)", () => {
    const state = { ...initialState({ mode: "full", baseUrl: "", country: "KR", syncEnabled: true, apiKeyPresent: false }), step: "store" as const };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(serialize(state)));
    renderCard();

    expect(screen.getByText(/매장 단계까지 했어요/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "이어서 하기" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "처음부터" }));
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
    expect(screen.getByLabelText("path")).toHaveTextContent("/setup/server/connect");
  });

  it("registered: shows what is connected, flags mappings the server no longer has, and the last sync", () => {
    const now = Date.now();
    useBackendSettingsStore.setState(registered);
    useServerMonitorStore.setState({
      status: { ...useServerMonitorStore.getState().status, lastSuccessAt: now - 3 * 60_000, lastFailureAt: now - 60_000 },
    });
    renderCard();

    expect(screen.getByRole("heading", { name: "매장 서버에 연결돼 있어요" })).toBeInTheDocument();
    expect(screen.getByText("robot-monitor-api.innergm.com (기본)")).toBeInTheDocument();
    expect(screen.getByText("Dosan · 대한민국")).toBeInTheDocument();
    expect(screen.getByText("Counter")).toBeInTheDocument();
    expect(screen.getByText("2대")).toBeInTheDocument();
    expect(screen.getByText("⚠ 1대는 서버에서 찾을 수 없어요")).toBeInTheDocument();
    expect(screen.getByText("3분 전")).toBeInTheDocument();
    expect(screen.getByText(/1분 전 실패/)).toBeInTheDocument();
    expect(screen.getByText("저장됨")).toBeInTheDocument();
  });

  it("a missing key links straight to the key screen", () => {
    useBackendSettingsStore.setState({ ...registered, apiKeyPresent: false });
    renderCard();

    expect(screen.getByRole("link", { name: "키 넣기" })).toHaveAttribute("href", "/setup/server/connect?step=key");
  });

  it("the sync switch saves at once, and flips back if the save fails", async () => {
    useBackendSettingsStore.setState(registered);
    save.mockImplementationOnce(async (settings: BackendSettingsDto) => ({ settings, pcSyncOk: null, pcSyncMessage: null }));
    renderCard();

    await act(async () => {
      fireEvent.click(screen.getByRole("switch", { name: "서버 동기화" }));
    });
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ isSyncEnabled: false, storeId: "s1" }));
    expect(screen.getByRole("heading", { name: "등록돼 있어요 · 동기화 꺼짐" })).toBeInTheDocument();

    save.mockRejectedValueOnce(new Error("disk full"));
    await act(async () => {
      fireEvent.click(screen.getByRole("switch", { name: "서버 동기화" }));
    });
    expect(useBackendSettingsStore.getState().isSyncEnabled).toBe(false);
  });

  it("등록 수정 opens the wizard in edit mode; 장치 연결 고치기 is left to the mapping panel", () => {
    useBackendSettingsStore.setState(registered);
    renderCard();

    expect(screen.queryByRole("button", { name: "장치 연결 고치기" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "연결 진단 열기" })).toHaveAttribute("href", "/diagnostics/status");
    fireEvent.click(screen.getByRole("button", { name: "등록 수정" }));
    expect(screen.getByLabelText("path")).toHaveTextContent("/setup/server/connect?step=edit");
  });
});

describe("relativeTime", () => {
  const t = (key: string, options?: Record<string, unknown>) => `${key}:${String(options?.count ?? "")}`;
  it("buckets minutes, hours and days", () => {
    expect(relativeTime(0, 30_000, t)).toBe("RegStatus_JustNow:");
    expect(relativeTime(0, 5 * 60_000, t)).toBe("RegStatus_MinutesAgo:5");
    expect(relativeTime(0, 2 * 3_600_000, t)).toBe("RegStatus_HoursAgo:2");
    expect(relativeTime(0, 3 * 86_400_000, t)).toBe("RegStatus_DaysAgo:3");
  });
});
