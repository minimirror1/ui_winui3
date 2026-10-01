import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { backendGetStoreList } from "@/ipc/backend";
import { backendSettingsInitialState, useBackendSettingsStore } from "@/stores/backendSettingsStore";
import { ServerPanel } from "./ServerPanel";

vi.mock("@/ipc/backend", () => ({
  backendGetSettings: vi.fn(),
  backendSaveSettings: vi.fn(),
  backendGetStoreList: vi.fn(),
  backendGetStoreDetail: vi.fn(),
  backendCompare: vi.fn(),
  apiKeyGetPresence: vi.fn(),
  apiKeySet: vi.fn(),
  backendCreateStore: vi.fn(),
  backendUpdateStore: vi.fn(),
  backendCreatePc: vi.fn(),
  backendUpdatePc: vi.fn(),
  backendCreateObject: vi.fn(),
  backendUpdateObject: vi.fn(),
}));

const getStoreList = vi.mocked(backendGetStoreList);

describe("Backend Settings — ServerPanel", () => {
  beforeEach(() => {
    getStoreList.mockReset();
    useBackendSettingsStore.setState(backendSettingsInitialState);
  });

  it("renders the cascade selects and the apply-server-values button", () => {
    render(<ServerPanel />);

    expect(screen.getByText("서버 선택")).toBeInTheDocument();
    expect(screen.getByLabelText("Country Code")).toBeInTheDocument();
    expect(screen.getByLabelText("Store")).toBeInTheDocument();
    expect(screen.getByLabelText("PC")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "서버 값 적용" })).toBeDisabled();
  });

  it("shows a loading indicator while the store list is being fetched, then the result", async () => {
    let resolveStoreList!: (value: Awaited<ReturnType<typeof backendGetStoreList>>) => void;
    getStoreList.mockReturnValue(
      new Promise((resolve) => {
        resolveStoreList = resolve;
      }),
    );

    render(<ServerPanel />);

    let pending!: Promise<void>;
    act(() => {
      // Deliberately not awaited: the mocked fetch is still pending at this point, so awaiting
      // the full call here would hang. The synchronous part (state -> "loadingStores") has
      // already run by the time `selectCountryCode` returns, per normal async-fn semantics.
      pending = useBackendSettingsStore.getState().selectCountryCode("KR");
    });

    expect(screen.getByText("불러오는 중…")).toBeInTheDocument();

    await act(async () => {
      resolveStoreList([{ storeId: "kr-1", storeName: "Seoul HQ", countryCode: "KR" }]);
      await pending;
    });

    expect(screen.queryByText("불러오는 중…")).not.toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Seoul HQ" })).toBeInTheDocument();
  });

  it("shows the Korean empty-result message when a country has no stores", async () => {
    getStoreList.mockResolvedValue([]);
    render(<ServerPanel />);

    await act(async () => {
      await useBackendSettingsStore.getState().selectCountryCode("KR");
    });

    expect(screen.getByText("해당 국가에 등록된 스토어가 없습니다.")).toBeInTheDocument();
  });

  it("gates the registration wizard on a country code being selected (IsRegistrationAvailable)", async () => {
    render(<ServerPanel />);

    const openButton = screen.getByRole("button", { name: "등록 마법사 열기" });
    expect(openButton).toBeDisabled();
    expect(screen.getByText("등록하려면 먼저 Country Code를 선택하세요.")).toBeInTheDocument();

    getStoreList.mockResolvedValue([]);
    await act(async () => {
      await useBackendSettingsStore.getState().selectCountryCode("KR");
    });

    expect(openButton).not.toBeDisabled();
    expect(screen.queryByText("등록하려면 먼저 Country Code를 선택하세요.")).not.toBeInTheDocument();
  });

  it("opens the registration wizard once a country code is selected", async () => {
    getStoreList.mockResolvedValue([]);
    render(<ServerPanel />);

    await act(async () => {
      await useBackendSettingsStore.getState().selectCountryCode("KR");
    });
    fireEvent.click(screen.getByRole("button", { name: "등록 마법사 열기" }));

    expect(screen.getByText("단계 1/3 — Store")).toBeInTheDocument();
  });
});
