import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import {
  apiKeyGetPresence,
  apiKeySetQuiet,
  backendConnectionTestQuiet,
  backendCreateObject,
  backendCreatePc,
  backendCreateStore,
  backendGetSettings,
  backendGetStoreDetail,
  backendGetStoreList,
  backendSaveSettingsQuiet,
  backendUpdatePc,
} from "@/ipc/backend";
import { systemHostname } from "@/ipc/app";
import { applyStoreRegionDefault } from "@/lib/storeRegionDefault";
import type { BackendConnectionTestReportDto } from "@/ipc/BackendConnectionTestReportDto";
import type { BackendConnectionTestStepDto } from "@/ipc/BackendConnectionTestStepDto";
import type { BackendSettingsDto } from "@/ipc/BackendSettingsDto";
import type { BackendStoreDetailDto } from "@/ipc/BackendStoreDetailDto";
import { ServerTab } from "@/routes/setup/ServerTab";
import { backendSettingsInitialState, useBackendSettingsStore } from "@/stores/backendSettingsStore";
import { useDeviceStore } from "@/stores/deviceStore";
import { savedDevicesSave } from "@/ipc/savedDevices";
import { makeDevice } from "@/test/fixtures";
import { useSavedDevicesStore } from "@/stores/savedDevicesStore";
import { useToastStore } from "@/stores/toastStore";
import { DEFAULT_BASE_URL } from "./constants";
import { initialState, type WizardState } from "./machine";
import { serialize, STORAGE_KEY } from "./persistence";

vi.mock("@/ipc/backend", () => ({
  backendGetSettings: vi.fn(),
  backendSaveSettings: vi.fn(),
  backendSaveSettingsQuiet: vi.fn(),
  backendGetStoreList: vi.fn(),
  backendGetStoreDetail: vi.fn(),
  backendCompare: vi.fn(),
  apiKeyGetPresence: vi.fn(),
  apiKeySet: vi.fn(),
  apiKeySetQuiet: vi.fn(),
  backendConnectionTestQuiet: vi.fn(),
  backendCreateStore: vi.fn(),
  backendCreatePc: vi.fn(),
  backendUpdatePc: vi.fn(),
  backendCreateObject: vi.fn(),
}));
vi.mock("@/ipc/app", () => ({ systemHostname: vi.fn() }));
vi.mock("@/lib/storeRegionDefault", () => ({ applyStoreRegionDefault: vi.fn(async () => null) }));
vi.mock("@/ipc/settings", () => ({ getAppSettings: vi.fn().mockRejectedValue(new Error("no tauri")) }));
vi.mock("@/ipc/savedDevices", () => ({ savedDevicesLoad: vi.fn().mockResolvedValue(null), savedDevicesSave: vi.fn() }));
vi.mock("@tauri-apps/plugin-clipboard-manager", () => ({
  readText: vi.fn().mockRejectedValue(new Error("no clipboard")),
  writeText: vi.fn().mockResolvedValue(undefined),
}));

const getSettings = vi.mocked(backendGetSettings);
const saveQuiet = vi.mocked(backendSaveSettingsQuiet);
const getStoreList = vi.mocked(backendGetStoreList);
const getStoreDetail = vi.mocked(backendGetStoreDetail);
const keyPresence = vi.mocked(apiKeyGetPresence);
const keySet = vi.mocked(apiKeySetQuiet);
const connTest = vi.mocked(backendConnectionTestQuiet);
const createStore = vi.mocked(backendCreateStore);
const createPc = vi.mocked(backendCreatePc);
const createObject = vi.mocked(backendCreateObject);
const hostname = vi.mocked(systemHostname);
const applyRegionDefault = vi.mocked(applyStoreRegionDefault);

const SECRET = "sk-test-0123456789";

function settings(overrides: Partial<BackendSettingsDto> = {}): BackendSettingsDto {
  return {
    isSyncEnabled: true,
    baseUrl: DEFAULT_BASE_URL,
    bearerToken: "",
    storeId: "",
    storeName: "",
    storeCountryCode: "",
    pcId: "",
    pcName: "",
    softwareVersion: "1.1.20",
    deviceObjectMappings: [],
    serverObjects: [],
    syncIntervalSeconds: 5,
    ...overrides,
  };
}

const STEP_IDS = ["Config", "Dns", "Tcp", "Tls", "Http", "Latency", "Auth", "Endpoint", "Clock", "Sync"] as const;

function report(
  overrides: Partial<Record<(typeof STEP_IDS)[number], Partial<BackendConnectionTestStepDto>>> = {},
  overall: BackendConnectionTestReportDto["overall"] = "Pass",
): BackendConnectionTestReportDto {
  return {
    startedAtMs: 0,
    totalMs: 80,
    overall,
    targetUrl: DEFAULT_BASE_URL,
    scheme: "https",
    host: "robot-monitor-api.innergm.com",
    port: 443,
    probePath: "/",
    apiKeyPresent: true,
    bearerPresent: false,
    steps: STEP_IDS.map((id) => ({
      id,
      status: "Pass" as const,
      elapsedMs: id === "Http" ? 42 : 1,
      code: null,
      detail: null,
      ...overrides[id],
    })),
  };
}

function detail(storeId: string, pcs: BackendStoreDetailDto["pcs"] = []): BackendStoreDetailDto {
  return { storeId, storeName: storeId.toUpperCase(), countryCode: "KR", pcs, address: null, latitude: null, longitude: null, timezone: null };
}

function LocationProbe() {
  const location = useLocation();
  return <output aria-label="path">{location.pathname + location.search}</output>;
}

function renderWizard(path = "/setup/server/connect") {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/setup/server" element={<ServerTab />} />
        <Route path="/setup/server/connect" element={<ServerTab />} />
        <Route path="*" element={null} />
      </Routes>
      <LocationProbe />
    </MemoryRouter>,
  );
}

function seedProgress(state: WizardState) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(serialize(state)));
}

const seedBase = () =>
  initialState({ mode: "full", baseUrl: DEFAULT_BASE_URL, country: "KR", syncEnabled: true, apiKeyPresent: true });

async function resume() {
  fireEvent.click(await screen.findByRole("button", { name: "이어서 하기" }));
}

const heading = (name: string) => screen.findByRole("heading", { level: 2, name });

describe("ServerWizard", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    useBackendSettingsStore.setState(backendSettingsInitialState);
    useToastStore.setState({ toasts: [] });
    useSavedDevicesStore.setState({ list: null, loaded: true, loadError: null });
    useDeviceStore.setState({ devices: {}, order: [] });
    getSettings.mockResolvedValue(settings());
    keyPresence.mockResolvedValue(false);
    connTest.mockResolvedValue(report());
    saveQuiet.mockImplementation(async (dto) => ({ settings: dto, pcSyncOk: null, pcSyncMessage: null }));
    keySet.mockResolvedValue(true);
    getStoreList.mockResolvedValue([]);
    hostname.mockResolvedValue("");
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("0 · intro", () => {
    it("offers 시작하기 without saved progress, moving focus to the next screen's heading", async () => {
      renderWizard();
      fireEvent.click(await screen.findByRole("button", { name: "시작하기" }));

      const h2 = await heading("어느 서버에 연결하시겠습니까?");
      expect(document.activeElement).toBe(h2);
      expect(within(screen.getByRole("list", { name: "등록 단계" })).getByText("서버")).toHaveAttribute("aria-current", "step");
      expect(screen.getByText("1 / 6단계 · 서버")).toBeInTheDocument();
    });

    it("with saved progress asks to resume; 처음부터 다시 clears it", async () => {
      seedProgress({ ...seedBase(), step: "store" });
      renderWizard();

      expect(await heading("하던 등록을 이어서 하시겠습니까?")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "처음부터 다시" }));

      expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
      expect(await screen.findByRole("button", { name: "시작하기" })).toBeInTheDocument();
    });

    it("나중에 하기 / Esc leave to the status card", async () => {
      renderWizard();
      await screen.findByRole("button", { name: "시작하기" });
      fireEvent.keyDown(screen.getByRole("heading", { level: 2 }), { key: "Escape" });

      expect(screen.getByLabelText("path")).toHaveTextContent(/^\/setup\/server$/);
    });

    it("the 나중에 하기 button leaves both beside the intro title and from the progress header", async () => {
      const { unmount } = renderWizard();
      await screen.findByRole("button", { name: "시작하기" });
      fireEvent.click(screen.getByRole("button", { name: "나중에 하기" }));
      expect(screen.getByLabelText("path")).toHaveTextContent(/^\/setup\/server$/);
      unmount();

      renderWizard();
      fireEvent.click(await screen.findByRole("button", { name: "시작하기" }));
      await heading("어느 서버에 연결하시겠습니까?");
      fireEvent.click(screen.getByRole("button", { name: "나중에 하기" }));
      expect(screen.getByLabelText("path")).toHaveTextContent(/^\/setup\/server$/);
    });
  });

  describe("1 · server", () => {
    async function openServer() {
      renderWizard();
      fireEvent.click(await screen.findByRole("button", { name: "시작하기" }));
      await heading("어느 서버에 연결하시겠습니까?");
    }

    it("checks the default server once on arrival and shows the result", async () => {
      await openServer();

      expect(await screen.findByText("✓ 서버에 연결됐습니다 (42ms)")).toBeInTheDocument();
      expect(connTest).toHaveBeenCalledTimes(1);
      expect(connTest).toHaveBeenCalledWith({ baseUrl: DEFAULT_BASE_URL, bearerToken: null });
      expect(screen.getByRole("button", { name: "다음" })).toBeEnabled();
    });

    it("a DNS failure shows the catalog block; 다시 시도 checks again", async () => {
      connTest.mockResolvedValueOnce(report({ Dns: { status: "Fail", code: "DnsFailed", detail: "no such host" } }, "Fail"));
      await openServer();

      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent("서버에 연결할 수 없습니다");
      expect(alert).toHaveTextContent("robot-monitor-api.innergm.com");
      fireEvent.click(within(alert).getByRole("button", { name: "다시 시도" }));

      expect(await screen.findByText("✓ 서버에 연결됐습니다 (42ms)")).toBeInTheDocument();
      expect(connTest).toHaveBeenCalledTimes(2);
    });

    it("an invalid custom address is flagged inline; 기본 서버로 되돌리기 restores the default", async () => {
      await openServer();
      await screen.findByText("✓ 서버에 연결됐습니다 (42ms)");
      fireEvent.click(screen.getByRole("button", { name: "다른 서버 주소 사용 (고급)" }));
      const input = screen.getByLabelText("서버 주소");
      fireEvent.change(input, { target: { value: "not a url" } });
      fireEvent.click(screen.getByRole("button", { name: "연결 확인하고 다음" }));

      expect(await screen.findByText("주소 형식이 맞지 않습니다. https://로 시작하는 전체 주소를 넣어 주십시오.")).toBeInTheDocument();
      expect(input).toHaveAttribute("aria-invalid", "true");
      expect(screen.getByRole("alert")).toHaveTextContent("서버 주소 형식이 맞지 않습니다");

      fireEvent.click(within(screen.getByRole("alert")).getByRole("button", { name: "기본 서버로 되돌리기" }));
      await screen.findByText("✓ 서버에 연결됐습니다 (42ms)");
      expect(input).toHaveValue(DEFAULT_BASE_URL);
    });

    it("an http:// address warns but still lets you continue, saving the new address", async () => {
      await openServer();
      await screen.findByText("✓ 서버에 연결됐습니다 (42ms)");
      connTest.mockResolvedValueOnce(
        report({ Config: { status: "Warn", code: "InsecureScheme" }, Tls: { status: "Skip", code: "NotApplicable" } }, "Warn"),
      );
      fireEvent.click(screen.getByRole("button", { name: "다른 서버 주소 사용 (고급)" }));
      fireEvent.change(screen.getByLabelText("서버 주소"), { target: { value: "http://test.local" } });
      fireEvent.click(screen.getByRole("button", { name: "연결 확인하고 다음" }));

      expect(await heading("API 키를 붙여 넣어 주십시오")).toBeInTheDocument();
      expect(connTest).toHaveBeenLastCalledWith({ baseUrl: "http://test.local", bearerToken: null });
      expect(saveQuiet).toHaveBeenCalledWith(expect.objectContaining({ baseUrl: "http://test.local", softwareVersion: "1.1.20" }));
    });

    it("offline: no call, the offline block instead", async () => {
      vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
      await openServer();

      expect(await screen.findByRole("alert")).toHaveTextContent("이 PC가 인터넷에 연결돼 있지 않습니다");
      expect(connTest).not.toHaveBeenCalled();
    });
  });

  describe("2 · API key", () => {
    async function openKey(present = false) {
      keyPresence.mockResolvedValue(present);
      renderWizard("/setup/server/connect?step=key");
      await heading("API 키를 붙여 넣어 주십시오");
    }

    it("a blank submit flags the field and focuses it", async () => {
      await openKey();
      fireEvent.click(screen.getByRole("button", { name: "키 확인하고 저장" }));

      expect(await screen.findByText("API 키를 붙여 넣어 주십시오.")).toBeInTheDocument();
      expect(document.activeElement).toBe(screen.getByLabelText("API 키"));
      expect(connTest).not.toHaveBeenCalled();
    });

    it("checks the trimmed key BEFORE saving it, clears the box, and opens the background-service gate", async () => {
      localStorage.setItem("acc:apiKeyPromptSkipped", "true");
      await openKey();
      const input = screen.getByLabelText("API 키") as HTMLInputElement;
      fireEvent.change(input, { target: { value: `  ${SECRET}  ` } });
      fireEvent.click(screen.getByRole("button", { name: "키 확인하고 저장" }));

      expect(await screen.findByText("✓ 키가 확인되고 저장됐습니다.")).toBeInTheDocument();
      expect(connTest).toHaveBeenCalledWith({ baseUrl: DEFAULT_BASE_URL, bearerToken: null, apiKey: SECRET });
      expect(keySet).toHaveBeenCalledWith(SECRET);
      expect(connTest.mock.invocationCallOrder[0]).toBeLessThan(keySet.mock.invocationCallOrder[0]);
      expect(input.value).toBe("");
      expect(screen.getByText("앞뒤 공백을 지웠습니다.")).toBeInTheDocument();
      expect(useBackendSettingsStore.getState().backendTasksAllowed).toBe(true);
      expect(useBackendSettingsStore.getState().apiKeyPresent).toBe(true);
      expect(localStorage.getItem("acc:apiKeyPromptSkipped")).toBeNull();

      // The key is nowhere: not in the DOM, storage, the stores, or a toast.
      expect(document.body.innerHTML).not.toContain(SECRET);
      expect(JSON.stringify({ ...localStorage })).not.toContain(SECRET);
      expect(JSON.stringify(useBackendSettingsStore.getState())).not.toContain(SECRET);
      expect(JSON.stringify(useToastStore.getState())).not.toContain(SECRET);

      // Primary now leads back (the top-right link reads the same).
      fireEvent.click(screen.getAllByRole("button", { name: "매장/서버 설정으로 돌아가기" })[1]);
      expect(screen.getByLabelText("path")).toHaveTextContent(/^\/setup\/server$/);
    });

    it("a rejected key (401) is never saved; 키 다시 입력 focuses the box; the key never shows in the error", async () => {
      connTest.mockResolvedValueOnce(report({ Auth: { status: "Fail", code: "AuthRejected", detail: `rejected ${SECRET}` } }, "Fail"));
      await openKey();
      fireEvent.change(screen.getByLabelText("API 키"), { target: { value: SECRET } });
      fireEvent.click(screen.getByRole("button", { name: "키 확인하고 저장" }));

      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent("API 키가 맞지 않습니다");
      expect(keySet).not.toHaveBeenCalled();
      fireEvent.click(within(alert).getByRole("button", { name: "자세히 보기" }));
      expect(document.body.innerHTML).not.toContain(SECRET);

      fireEvent.click(within(alert).getByRole("button", { name: "키 다시 입력" }));
      expect(document.activeElement).toBe(screen.getByLabelText("API 키"));
    });

    it("a 403 shows the permission block", async () => {
      connTest.mockResolvedValueOnce(report({ Auth: { status: "Fail", code: "AuthForbidden" } }, "Fail"));
      await openKey();
      fireEvent.change(screen.getByLabelText("API 키"), { target: { value: SECRET } });
      fireEvent.click(screen.getByRole("button", { name: "키 확인하고 저장" }));

      expect(await screen.findByRole("alert")).toHaveTextContent("이 키로는 접근할 수 없습니다");
      expect(keySet).not.toHaveBeenCalled();
    });

    it("a keyring failure after a good check shows the KeyStore block", async () => {
      keySet.mockRejectedValueOnce("keyring unavailable");
      await openKey();
      fireEvent.change(screen.getByLabelText("API 키"), { target: { value: SECRET } });
      fireEvent.click(screen.getByRole("button", { name: "키 확인하고 저장" }));

      expect(await screen.findByRole("alert")).toHaveTextContent("이 PC에 키를 저장하지 못했습니다");
      expect(useBackendSettingsStore.getState().apiKeyPresent).toBe(false);
    });

    it("with a stored key, 저장된 키 그대로 쓰기 is the default and checks without saving anything", async () => {
      await openKey(true);
      expect(screen.getByRole("radio", { name: "저장된 키 그대로 쓰기" })).toBeChecked();
      expect(screen.queryByLabelText("API 키")).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "키 확인하고 저장" }));

      expect(await screen.findByText("✓ 키가 확인되고 저장됐습니다.")).toBeInTheDocument();
      expect(connTest).toHaveBeenCalledWith({ baseUrl: DEFAULT_BASE_URL, bearerToken: null });
      expect(keySet).not.toHaveBeenCalled();
    });

    it("the 보기 toggle switches the input type", async () => {
      await openKey();
      const input = screen.getByLabelText("API 키");
      expect(input).toHaveAttribute("type", "password");
      fireEvent.click(screen.getByRole("button", { name: "API 키 보기" }));
      expect(input).toHaveAttribute("type", "text");
      expect(screen.getByRole("button", { name: "API 키 숨기기" })).toHaveAttribute("aria-pressed", "true");
    });
  });

  describe("3 · store", () => {
    async function openStore(stores = [
      { storeId: "s1", storeName: "Dosan", countryCode: "KR" },
      { storeId: "s2", storeName: "Hongdae", countryCode: "KR" },
    ]) {
      getStoreList.mockResolvedValue(stores);
      seedProgress({ ...seedBase(), step: "store" });
      renderWizard();
      await resume();
      await heading("이 PC가 놓인 매장을 골라 주십시오");
    }

    it("lists the default country's stores, filters by search, pins and preselects the current store", async () => {
      getSettings.mockResolvedValue(settings({ storeId: "s2", pcId: "p", storeName: "Hongdae", storeCountryCode: "KR" }));
      await openStore();

      const list = await screen.findByRole("listbox", { name: "매장 목록" });
      expect(getStoreList).toHaveBeenCalledWith("KR");
      const options = within(list).getAllByRole("option");
      expect(options[0]).toHaveTextContent("Hongdae");
      expect(options[0]).toHaveTextContent("현재 매장");
      expect(options[0]).toHaveAttribute("aria-selected", "true");

      fireEvent.change(screen.getByLabelText("매장 검색"), { target: { value: " dos " } });
      expect(within(list).getAllByRole("option")).toHaveLength(1);
    });

    it("no search match → the primary becomes 새 매장 만들기, the only entry, and opens the form with the name filled in", async () => {
      await openStore();
      await screen.findByRole("listbox");
      expect(screen.getByRole("button", { name: "이 매장으로 계속" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "찾는 매장이 없습니까? 새 매장 만들기" })).toBeInTheDocument();

      fireEvent.change(screen.getByLabelText("매장 검색"), { target: { value: "Seongsu" } });
      expect(screen.getByText('"Seongsu" 검색 결과가 없습니다.')).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "이 매장으로 계속" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /찾는 매장이 없습니까/ })).not.toBeInTheDocument();
      const create = screen.getAllByRole("button", { name: /만들기/ });
      expect(create).toHaveLength(1);
      expect(create[0]).toHaveAttribute("data-wizard-primary");
      fireEvent.click(create[0]);

      expect(screen.getByLabelText(/매장 이름/)).toHaveValue("Seongsu");
      expect(createStore).not.toHaveBeenCalled();
    });

    it("clearing a no-match search brings back the list and 이 매장으로 계속", async () => {
      await openStore();
      await screen.findByRole("listbox");
      fireEvent.change(screen.getByLabelText("매장 검색"), { target: { value: "Seongsu" } });
      fireEvent.change(screen.getByLabelText("매장 검색"), { target: { value: "" } });

      expect(screen.getByRole("button", { name: "이 매장으로 계속" })).toHaveAttribute("data-wizard-primary");
      expect(screen.queryByRole("button", { name: "새 매장 만들기" })).not.toBeInTheDocument();
    });

    it("the open form retitles the screen, says the store is only created at 등록하기, and shows the default hours", async () => {
      await openStore();
      fireEvent.click(await screen.findByRole("button", { name: "찾는 매장이 없습니까? 새 매장 만들기" }));

      const title = screen.getByRole("heading", { level: 2, name: "새 매장 정보를 입력해 주십시오" });
      expect(title).toHaveAccessibleDescription(/마지막 단계에서 '등록하기'를 눌러야 서버에 만들어집니다/);
      // Visible without expanding 더 입력하기 (선택).
      expect(screen.getByRole("button", { name: "더 입력하기 (선택)" })).toHaveAttribute("aria-expanded", "false");
      expect(screen.getByText(/매일 09:00–18:00으로 등록됩니다/)).toBeInTheDocument();

      // 이전 is the only way back to the list: no in-form back link.
      expect(screen.queryByRole("button", { name: /목록으로 돌아가기/ })).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "이전" }));
      expect(screen.getByRole("heading", { level: 2, name: "이 PC가 놓인 매장을 골라 주십시오" })).toHaveAccessibleDescription(
        /이미 등록된 매장이면 고르기만 하면 됩니다/,
      );
      expect(screen.getByLabelText("path")).toHaveTextContent(/^\/setup\/server\/connect/);
      expect(screen.getByRole("listbox", { name: "매장 목록" })).toBeInTheDocument();
      expect(screen.queryByText(/매일 09:00–18:00으로 등록됩니다/)).not.toBeInTheDocument();
      expect(createStore).not.toHaveBeenCalled();
    });

    it("the open form shows the country once — in the 나라 editor, with no separate 바꾸기 line", async () => {
      await openStore();
      fireEvent.click(await screen.findByRole("button", { name: "찾는 매장이 없습니까? 새 매장 만들기" }));

      expect(screen.getByLabelText("나라")).toHaveValue("KR");
      expect(screen.getByText(/대한민국/)).toHaveAttribute("id", "wizard-store-country-help");
      expect(screen.queryByRole("button", { name: "바꾸기" })).not.toBeInTheDocument();
    });

    it("이전 from the store list goes back to the API key step", async () => {
      await openStore();
      await screen.findByRole("listbox");
      fireEvent.click(screen.getByRole("button", { name: "이전" }));
      expect(await heading("API 키를 붙여 넣어 주십시오")).toBeInTheDocument();
    });

    it("an empty country offers 새 매장 만들기; missing fields and a bad latitude are flagged, nothing is created", async () => {
      await openStore([]);
      expect(await screen.findByText("대한민국에는 아직 등록된 매장이 없습니다")).toBeInTheDocument();
      // One entry only, and it is the primary — no 이 매장으로 계속 that could only complain.
      expect(screen.queryByRole("button", { name: "이 매장으로 계속" })).not.toBeInTheDocument();
      expect(screen.getAllByRole("button", { name: /만들기/ })).toHaveLength(1);
      expect(screen.getByRole("button", { name: "새 매장 만들기" })).toHaveAttribute("data-wizard-primary");
      fireEvent.click(screen.getByRole("button", { name: "새 매장 만들기" }));
      fireEvent.click(screen.getByRole("button", { name: "더 입력하기 (선택)" }));
      fireEvent.change(screen.getByLabelText("위도"), { target: { value: "abc" } });

      const primary = screen.getByRole("button", { name: "새 매장으로 계속" });
      expect(primary).toBeEnabled();
      fireEvent.click(primary);

      expect(screen.getByText("매장 이름을 넣어 주십시오.")).toBeInTheDocument();
      expect(screen.getByText("주소를 넣어 주십시오.")).toBeInTheDocument();
      expect(screen.getByText("숫자로 넣어 주십시오 (예: 37.5245).")).toBeInTheDocument();
      expect(document.activeElement).toBe(screen.getByLabelText(/매장 이름/));

      fireEvent.change(screen.getByLabelText(/매장 이름/), { target: { value: "Seongsu" } });
      fireEvent.change(screen.getByLabelText(/주소/), { target: { value: "Seoul" } });
      fireEvent.change(screen.getByLabelText("위도"), { target: { value: "37.5" } });
      fireEvent.click(primary);

      expect(await heading("이 PC를 어떤 이름으로 등록하시겠습니까?")).toBeInTheDocument();
      expect(createStore).not.toHaveBeenCalled();
    });

    it("a failed 계속 lists every invalid field in a summary that jumps to each field and shrinks as they are fixed", async () => {
      await openStore([]);
      fireEvent.click(await screen.findByRole("button", { name: "새 매장 만들기" }));
      // Typing and leaving fields shows no summary before a 계속 attempt.
      fireEvent.blur(screen.getByLabelText(/매장 이름/));
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();

      const more = screen.getByRole("button", { name: "더 입력하기 (선택)" });
      fireEvent.click(more);
      fireEvent.change(screen.getByLabelText("위도"), { target: { value: "abc" } });
      fireEvent.click(more); // Closed again: the summary has to reopen it.
      expect(screen.queryByLabelText("위도")).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "새 매장으로 계속" }));

      const summary = screen.getByRole("alert", { name: "확인이 필요한 항목 3개" });
      const items = () => within(summary).queryAllByRole("button").map((button) => button.textContent);
      expect(items()).toEqual(["매장 이름", "주소", "위도"]);
      expect(summary).toHaveAttribute("tabindex", "-1");
      // Focus stays on the first invalid field, not the summary; inline errors stay too.
      expect(document.activeElement).toBe(screen.getByLabelText(/매장 이름/));
      expect(screen.getByText("매장 이름을 넣어 주십시오.")).toBeInTheDocument();

      fireEvent.click(within(summary).getByRole("button", { name: "위도" }));
      expect(more).toHaveAttribute("aria-expanded", "true");
      expect(document.activeElement).toBe(screen.getByLabelText("위도"));
      expect(screen.getByText("숫자로 넣어 주십시오 (예: 37.5245).")).toBeInTheDocument();

      fireEvent.click(within(summary).getByRole("button", { name: "주소" }));
      expect(document.activeElement).toBe(screen.getByLabelText(/주소/));

      fireEvent.change(screen.getByLabelText(/매장 이름/), { target: { value: "Seongsu" } });
      expect(summary).toHaveAccessibleName("확인이 필요한 항목 2개");
      expect(items()).toEqual(["주소", "위도"]);
      fireEvent.change(screen.getByLabelText(/주소/), { target: { value: "Seoul" } });
      fireEvent.change(screen.getByLabelText("위도"), { target: { value: "37.5" } });
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(createStore).not.toHaveBeenCalled();
    });

    it("a fixed field's error clears as soon as its value is valid; typing adds no new error", async () => {
      await openStore([]);
      fireEvent.click(await screen.findByRole("button", { name: "새 매장 만들기" }));
      fireEvent.click(screen.getByRole("button", { name: "더 입력하기 (선택)" }));
      fireEvent.change(screen.getByLabelText("위도"), { target: { value: "abc" } });
      fireEvent.change(screen.getByLabelText("경도"), { target: { value: "x" } });
      fireEvent.click(screen.getByRole("button", { name: "새 매장으로 계속" }));

      const name = screen.getByLabelText(/매장 이름/);
      const address = screen.getByLabelText(/주소/);
      const lat = screen.getByLabelText("위도");
      const lng = screen.getByLabelText("경도");
      for (const input of [name, address, lat, lng]) {
        expect(input).toHaveAttribute("aria-invalid", "true");
      }
      expect(screen.getAllByText("숫자로 넣어 주십시오 (예: 37.5245).")).toHaveLength(2);

      fireEvent.change(name, { target: { value: "Dosan" } });
      expect(screen.queryByText("매장 이름을 넣어 주십시오.")).not.toBeInTheDocument();
      expect(name).not.toHaveAttribute("aria-invalid", "true");

      fireEvent.change(address, { target: { value: "Seoul" } });
      expect(screen.queryByText("주소를 넣어 주십시오.")).not.toBeInTheDocument();

      fireEvent.change(lat, { target: { value: "37.5446" } });
      expect(screen.getAllByText("숫자로 넣어 주십시오 (예: 37.5245).")).toHaveLength(1);
      expect(lat).not.toHaveAttribute("aria-invalid", "true");

      // Still invalid → the existing error stays; then valid → gone.
      fireEvent.change(lng, { target: { value: "127.0x" } });
      expect(lng).toHaveAttribute("aria-invalid", "true");
      fireEvent.change(lng, { target: { value: "127.0595" } });
      expect(screen.queryByText("숫자로 넣어 주십시오 (예: 37.5245).")).not.toBeInTheDocument();

      // Emptying a now-clean field does not raise a new error while typing.
      fireEvent.change(name, { target: { value: "" } });
      expect(screen.queryByText("매장 이름을 넣어 주십시오.")).not.toBeInTheDocument();
      expect(createStore).not.toHaveBeenCalled();
    });

    it("blurring an empty name by pressing 더 입력하기 opens it on the first click; the error follows the click", async () => {
      await openStore([]);
      fireEvent.click(await screen.findByRole("button", { name: "새 매장 만들기" }));
      const name = screen.getByLabelText(/매장 이름/);
      const more = screen.getByRole("button", { name: "더 입력하기 (선택)" });

      // Browser order for a press: pointerdown → blur/focus → pointerup → click.
      fireEvent.pointerDown(more);
      fireEvent.blur(name, { relatedTarget: more });
      expect(screen.queryByText("매장 이름을 넣어 주십시오.")).not.toBeInTheDocument();
      fireEvent.pointerUp(more);
      fireEvent.click(more);

      expect(more).toHaveAttribute("aria-expanded", "true");
      expect(screen.getByLabelText("위도")).toBeInTheDocument();
      expect(await screen.findByText("매장 이름을 넣어 주십시오.")).toBeInTheDocument();
    });

    it("leaving an empty name with the keyboard flags it right away", async () => {
      await openStore([]);
      fireEvent.click(await screen.findByRole("button", { name: "새 매장 만들기" }));
      fireEvent.blur(screen.getByLabelText(/매장 이름/));

      expect(screen.getByText("매장 이름을 넣어 주십시오.")).toBeInTheDocument();
    });

    describe("duplicate store name", () => {
      async function openFormWith(name: string) {
        await openStore();
        fireEvent.click(await screen.findByRole("button", { name: "찾는 매장이 없습니까? 새 매장 만들기" }));
        fireEvent.change(screen.getByLabelText(/매장 이름/), { target: { value: name } });
        fireEvent.change(screen.getByLabelText(/주소/), { target: { value: "Seoul" } });
      }
      const ask = () => screen.queryByRole("alertdialog", { name: "같은 이름의 매장이 이미 있습니다" });
      const pressPrimary = () => fireEvent.click(screen.getByRole("button", { name: "새 매장으로 계속" }));

      it("keeps the warning, and 새 매장으로 계속 asks first instead of moving on", async () => {
        await openFormWith(" dosan ");
        expect(screen.getByText("같은 이름의 매장이 이미 있습니다.")).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "목록에서 보기" })).toBeInTheDocument();
        expect(ask()).not.toBeInTheDocument();

        pressPrimary();

        const block = ask()!;
        expect(block).toHaveAccessibleDescription("'dosan' 매장이 이미 서버에 있습니다. 그래도 같은 이름으로 새로 만드시겠습니까?");
        expect(document.activeElement).toBe(within(block).getByRole("button", { name: "다른 이름으로 바꾸기" }));
        expect(screen.getByRole("heading", { level: 2, name: "새 매장 정보를 입력해 주십시오" })).toBeInTheDocument();
        expect(createStore).not.toHaveBeenCalled();
      });

      it("marks the name field as the block's error anchor, so revealing the block keeps the name in sight (t19-c26b)", async () => {
        await openFormWith("Dosan");
        pressPrimary();

        const field = screen.getByLabelText(/매장 이름/).closest("[data-wizard-field]")!;
        expect(field).toHaveAttribute("data-wizard-error-anchor");
        expect(document.querySelectorAll("[data-wizard-error-anchor]")).toHaveLength(1);
        expect(field.compareDocumentPosition(ask()!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      });

      it("다른 이름으로 바꾸기 closes the block and puts focus on the name", async () => {
        await openFormWith("Dosan");
        pressPrimary();
        fireEvent.click(screen.getByRole("button", { name: "다른 이름으로 바꾸기" }));

        expect(ask()).not.toBeInTheDocument();
        expect(document.activeElement).toBe(screen.getByLabelText(/매장 이름/));
        expect(screen.getByRole("heading", { level: 2, name: "새 매장 정보를 입력해 주십시오" })).toBeInTheDocument();
      });

      it("while the block asks, the footer 새 매장으로 계속 is disabled (이전 stays) and Enter cannot bypass it", async () => {
        await openFormWith("Dosan");
        const primary = screen.getByRole("button", { name: "새 매장으로 계속" });
        expect(primary).toBeEnabled();
        pressPrimary();

        expect(primary).toBeDisabled();
        expect(screen.getByRole("button", { name: "이전" })).toBeEnabled();
        fireEvent.keyDown(screen.getByLabelText(/주소/), { key: "Enter" });
        expect(ask()).toBeInTheDocument();
        expect(screen.getByRole("heading", { level: 2, name: "새 매장 정보를 입력해 주십시오" })).toBeInTheDocument();
        expect(createStore).not.toHaveBeenCalled();

        fireEvent.click(screen.getByRole("button", { name: "다른 이름으로 바꾸기" }));
        expect(primary).toBeEnabled();
      });

      it("그래도 만들기 continues to the PC step with the new store; coming back with the same name does not ask again", async () => {
        await openFormWith("Dosan");
        pressPrimary();
        fireEvent.click(screen.getByRole("button", { name: "그래도 만들기" }));

        expect(await heading("이 PC를 어떤 이름으로 등록하시겠습니까?")).toBeInTheDocument();
        expect(createStore).not.toHaveBeenCalled();

        fireEvent.click(screen.getByRole("button", { name: "이전" }));
        await heading("새 매장 정보를 입력해 주십시오");
        expect(screen.getByLabelText(/매장 이름/)).toHaveValue("Dosan");
        pressPrimary();
        expect(await heading("이 PC를 어떤 이름으로 등록하시겠습니까?")).toBeInTheDocument();
        expect(ask()).not.toBeInTheDocument();
      });

      it("a confirmation holds only for that name: editing the name closes the block and asks again", async () => {
        await openFormWith("Dosan");
        pressPrimary();
        const name = screen.getByLabelText(/매장 이름/);
        fireEvent.change(name, { target: { value: "Hongdae" } });
        expect(ask()).not.toBeInTheDocument();
        pressPrimary();
        expect(ask()).toHaveAccessibleDescription(/'Hongdae'/);
        expect(screen.queryByRole("heading", { name: "이 PC를 어떤 이름으로 등록하시겠습니까?" })).not.toBeInTheDocument();
      });

      it("treats a name differing only in whitespace as the same name", async () => {
        await openStore([{ storeId: "s1", storeName: "Costa  Mesa ", countryCode: "KR" }]);
        fireEvent.click(await screen.findByRole("button", { name: "찾는 매장이 없습니까? 새 매장 만들기" }));
        fireEvent.change(screen.getByLabelText(/매장 이름/), { target: { value: " costa   mesa" } });
        fireEvent.change(screen.getByLabelText(/주소/), { target: { value: "Seoul" } });
        pressPrimary();

        expect(ask()).toBeInTheDocument();
      });

      it("carries the new name on with whitespace runs collapsed, into the proposed PC name too", async () => {
        await openFormWith("  Seongsu   Flagship ");
        pressPrimary();

        await heading("이 PC를 어떤 이름으로 등록하시겠습니까?");
        await waitFor(() => expect(screen.getByLabelText(/PC 이름/)).toHaveValue("Seongsu Flagship PC 1"));
        fireEvent.click(screen.getByRole("button", { name: "이전" }));
        await heading("새 매장 정보를 입력해 주십시오");
        expect(screen.getByLabelText(/매장 이름/)).toHaveValue("Seongsu Flagship");
      });

      it("a unique name continues without asking", async () => {
        await openFormWith("Seongsu");
        expect(screen.queryByText("같은 이름의 매장이 이미 있습니다.")).not.toBeInTheDocument();
        pressPrimary();

        expect(await heading("이 PC를 어떤 이름으로 등록하시겠습니까?")).toBeInTheDocument();
        expect(ask()).not.toBeInTheDocument();
      });

      it("Esc inside the block cancels it and stays in the wizard", async () => {
        await openFormWith("Dosan");
        pressPrimary();
        fireEvent.keyDown(screen.getByRole("button", { name: "다른 이름으로 바꾸기" }), { key: "Escape" });

        expect(ask()).not.toBeInTheDocument();
        expect(document.activeElement).toBe(screen.getByLabelText(/매장 이름/));
        expect(screen.getByRole("heading", { level: 2, name: "새 매장 정보를 입력해 주십시오" })).toBeInTheDocument();
        expect(screen.getByLabelText("path")).toHaveTextContent(/^\/setup\/server\/connect/);
      });
    });

    it("a 5xx store list shows the server block; 다시 시도 reloads", async () => {
      getStoreList.mockRejectedValueOnce("<html><body>503 Service Unavailable</body></html>");
      seedProgress({ ...seedBase(), step: "store" });
      renderWizard();
      await resume();

      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent("서버에 일시적인 문제가 있습니다");
      getStoreList.mockResolvedValueOnce([{ storeId: "s1", storeName: "Dosan", countryCode: "KR" }]);
      fireEvent.click(within(alert).getByRole("button", { name: "다시 시도" }));

      expect(await screen.findByRole("option", { name: /Dosan/ })).toBeInTheDocument();
    });

    it("picking an existing store loads its detail and continues", async () => {
      getStoreDetail.mockResolvedValue(detail("s1"));
      await openStore();
      fireEvent.click(await screen.findByRole("option", { name: /Dosan/ }));
      fireEvent.click(screen.getByRole("button", { name: "이 매장으로 계속" }));

      expect(await heading("이 PC를 어떤 이름으로 등록하시겠습니까?")).toBeInTheDocument();
      expect(getStoreDetail).toHaveBeenCalledWith("s1");
    });

    it("the country help line names the typed code's country, and only for a valid code", async () => {
      await openStore();
      const input = screen.getByRole("combobox", { name: "나라" });
      const help = document.getElementById(input.getAttribute("aria-describedby")!.split(" ")[0])!;
      expect(help).toHaveTextContent("대한민국 · 서버가 나라별로 매장을 나눠 보관합니다.");

      fireEvent.change(input, { target: { value: "jp" } });
      expect(help).toHaveTextContent("일본 · 서버가 나라별로 매장을 나눠 보관합니다.");

      fireEvent.change(input, { target: { value: "ZZ" } });
      expect(help.textContent).toBe("서버가 나라별로 매장을 나눠 보관합니다.");
      // "ZZ" matches "Brazzaville", so the error waits until the box is left without a pick.
      fireEvent.blur(input);
      // The inline error joins the help text rather than replacing it.
      expect(input.getAttribute("aria-describedby")!.split(" ")).toHaveLength(2);
      expect(input).toHaveAccessibleDescription(/서버가 나라별로 매장을 나눠 보관합니다\..*국가 코드가 아닙니다/);
    });

    it("the 나라 field finds a country typed in English and picks it with the keyboard", async () => {
      await openStore();
      const input = screen.getByRole("combobox", { name: "나라" });
      getStoreList.mockClear();

      fireEvent.change(input, { target: { value: "japan" } });
      const first = within(screen.getByRole("listbox", { name: "국가 후보" })).getAllByRole("option")[0];
      expect(first).toHaveAccessibleName("일본 / Japan / JP");
      fireEvent.keyDown(input, { key: "ArrowDown" });
      fireEvent.keyDown(input, { key: "Enter" });

      expect(input).toHaveValue("JP");
      expect(screen.queryByRole("listbox", { name: "국가 후보" })).not.toBeInTheDocument();
      await waitFor(() => expect(getStoreList).toHaveBeenCalledWith("JP"));
    });

    it("without a pick, 이 매장으로 계속 says what to do", async () => {
      await openStore();
      await screen.findByRole("listbox");
      fireEvent.click(screen.getByRole("button", { name: "이 매장으로 계속" }));

      expect(screen.getByText("목록에서 매장을 골라 주십시오.")).toBeInTheDocument();
    });
  });

  describe("4 · this PC", () => {
    function atPc(pcs: BackendStoreDetailDto["pcs"]) {
      getStoreDetail.mockResolvedValue(detail("s1", pcs));
      seedProgress({ ...seedBase(), step: "pc", store: { ...seedBase().store, choice: { kind: "existing", storeId: "s1", storeName: "Dosan" } } });
    }

    const COUNTER = { pcId: "p1", pcName: "Counter", swVersion: null, objects: [{ objectId: "o-arm", objectName: "Arm" }] };
    const KIOSK = {
      pcId: "p2",
      pcName: "Kiosk",
      swVersion: null,
      objects: [
        { objectId: "o-head", objectName: "Head" },
        { objectId: "o-tail", objectName: "Tail" },
      ],
    };
    const group = () => screen.findByRole("radiogroup", { name: "이 PC는 어느 PC입니까?" });

    it("recognises this PC's existing registration (branch A): the saved PC is preselected and badged", async () => {
      getSettings.mockResolvedValue(settings({ pcId: "p1" }));
      atPc([COUNTER, KIOSK]);
      renderWizard();
      await resume();

      const radios = within(await group());
      await waitFor(() => expect(radios.getByRole("radio", { name: /Counter/ })).toBeChecked());
      expect(radios.getByRole("radio", { name: /Kiosk/ })).not.toBeChecked();
      expect(radios.getByRole("radio", { name: /새 PC로 등록/ })).not.toBeChecked();
      expect(radios.getByRole("radio", { name: /Counter/ })).toHaveAccessibleName(/이 컴퓨터로 이미 등록된 PC/);
      expect(radios.getByRole("radio", { name: /Kiosk/ })).not.toHaveAccessibleName(/이 컴퓨터로 이미 등록된 PC/);
      expect(screen.getByLabelText(/PC 이름/)).toHaveValue("Counter");
      expect(screen.getByText("이름을 바꾸면 등록할 때 서버에도 반영됩니다.")).toBeInTheDocument();
      expect(screen.queryByLabelText(/소프트웨어 버전/)).not.toBeInTheDocument();
    });

    it("lists the store's PCs without any click; 새 PC로 등록 is the default, with a hint and a duplicate warning for the computer name", async () => {
      hostname.mockResolvedValue("Counter");
      atPc([COUNTER, KIOSK]);
      renderWizard();
      await resume();

      const radios = within(await group());
      expect(radios.getAllByRole("radio")).toHaveLength(3);
      expect(radios.getByRole("radio", { name: /새 PC로 등록/ })).toBeChecked();
      expect(radios.getByRole("radio", { name: /Kiosk/ })).toHaveAccessibleName(/장치 2대/);
      // Same name as the computer: hinted on the option, but not picked for the user.
      expect(radios.getByRole("radio", { name: /Counter/ })).toHaveAccessibleName(/컴퓨터 이름과 같습니다/);
      expect(radios.getByRole("radio", { name: /Counter/ })).not.toBeChecked();
      await waitFor(() => expect(screen.getByLabelText(/PC 이름/)).toHaveValue("Counter"));
      expect(screen.getByText("이 매장에 같은 이름의 PC가 있습니다. 이 PC가 그 PC라면 위 목록에서 고르십시오.")).toBeInTheDocument();
    });

    it("picking an existing PC fills its name and moves on to that PC's objects; registering creates no PC", async () => {
      useSavedDevicesStore.setState({
        list: { version: 1, savedAt: "", devices: [{ id: 1, name: "Arm", note: null }, { id: 2, name: "Head", note: null }] },
        loaded: true,
      });
      atPc([COUNTER, KIOSK]);
      renderWizard();
      await resume();

      const radios = within(await group());
      await waitFor(() => expect(screen.getByLabelText(/PC 이름/)).toHaveValue("Dosan PC 3"));
      fireEvent.click(radios.getByRole("radio", { name: /Kiosk/ }));
      expect(radios.getByRole("radio", { name: /Kiosk/ })).toBeChecked();
      expect(radios.getByRole("radio", { name: /새 PC로 등록/ })).not.toBeChecked();
      expect(screen.getByLabelText(/PC 이름/)).toHaveValue("Kiosk");
      expect(screen.getByText("이름을 바꾸면 등록할 때 서버에도 반영됩니다.")).toBeInTheDocument();
      expect(screen.queryByText(/같은 이름의 PC가 있습니다/)).not.toBeInTheDocument();
      // Picking alone writes nothing to the server.
      expect(createPc).not.toHaveBeenCalled();
      expect(vi.mocked(backendUpdatePc)).not.toHaveBeenCalled();

      fireEvent.click(screen.getByRole("button", { name: "다음" }));
      expect(await heading("매장 장치를 서버에 연결합니다")).toBeInTheDocument();
      const armSelect = await screen.findByLabelText("Arm의 서버 오브제");
      const offered = within(armSelect)
        .getAllByRole("option")
        .map((option) => (option as HTMLOptionElement).value);
      // Kiosk's objects only — Counter's object stays with Counter.
      expect(offered).toEqual(["create", "obj:o-head", "obj:o-tail", "none"]);
      expect(armSelect).toHaveValue("none");
      expect(screen.getByLabelText("Head의 서버 오브제")).toHaveValue("obj:o-head");

      fireEvent.click(screen.getByRole("button", { name: "다음" }));
      expect(await heading("이대로 등록하시겠습니까?")).toBeInTheDocument();
      expect(screen.getByText(/Kiosk — 기존 등록 사용/)).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "등록하기" }));

      expect(await heading("연결이 끝났습니다")).toBeInTheDocument();
      expect(createPc).not.toHaveBeenCalled();
      expect(vi.mocked(backendUpdatePc)).not.toHaveBeenCalled();
      expect(saveQuiet).toHaveBeenLastCalledWith(
        expect.objectContaining({ storeId: "s1", pcId: "p2", pcName: "Kiosk", deviceObjectMappings: [{ deviceId: 2, objectId: "o-head" }] }),
      );
    });

    it("새 PC로 등록 instead of the saved PC proposes a name and registers a new PC", async () => {
      getSettings.mockResolvedValue(settings({ pcId: "p1" }));
      createPc.mockResolvedValue({ storeId: "s1", pcId: "pc-new" });
      atPc([COUNTER, KIOSK]);
      renderWizard();
      await resume();

      const radios = within(await group());
      await waitFor(() => expect(radios.getByRole("radio", { name: /Counter/ })).toBeChecked());
      fireEvent.click(radios.getByRole("radio", { name: /새 PC로 등록/ }));
      expect(radios.getByRole("radio", { name: /새 PC로 등록/ })).toBeChecked();
      expect(radios.getByRole("radio", { name: /Counter/ })).not.toBeChecked();
      expect(screen.getByLabelText(/PC 이름/)).toHaveValue("Dosan PC 3");
      expect(screen.getByText("매장 이름으로 미리 채웠습니다.")).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "다음" }));
      fireEvent.click(await screen.findByRole("button", { name: "나중에 연결하고 다음" }));
      expect(await heading("이대로 등록하시겠습니까?")).toBeInTheDocument();
      expect(screen.getByText(/Dosan PC 3 — 새로 등록합니다/)).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "등록하기" }));

      expect(await heading("연결이 끝났습니다")).toBeInTheDocument();
      expect(createPc).toHaveBeenCalledWith("s1", { pcName: "Dosan PC 3", swVersion: "1.1.20" });
      expect(saveQuiet).toHaveBeenLastCalledWith(expect.objectContaining({ pcId: "pc-new", pcName: "Dosan PC 3" }));
    });

    it("a new store has no PCs to choose from — just the name", async () => {
      seedProgress({
        ...seedBase(),
        step: "pc",
        store: { ...seedBase().store, choice: { kind: "new", name: "Seongsu", address: "Seoul", timezone: "Asia/Seoul", lat: "", lng: "" } },
      });
      renderWizard();
      await resume();

      await waitFor(() => expect(screen.getByLabelText(/PC 이름/)).toHaveValue("Seongsu PC 1"));
      expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument();
      expect(screen.queryByRole("radio")).not.toBeInTheDocument();
    });

    it("proposes `{store} PC {n}` and warns about a duplicate name", async () => {
      atPc([{ pcId: "p9", pcName: "Dosan PC 2", swVersion: null, objects: [{ objectId: "o", objectName: "A" }] }]);
      renderWizard();
      await resume();

      const input = await screen.findByLabelText(/PC 이름/);
      await waitFor(() => expect(input).toHaveValue("Dosan PC 2"));
      expect(screen.getByText("매장 이름으로 미리 채웠습니다.")).toBeInTheDocument();
      expect(screen.getByText(/이 매장에 같은 이름의 PC가 있습니다/)).toBeInTheDocument();

      fireEvent.click(screen.getByRole("radio", { name: /Dosan PC 2/ }));
      expect(screen.getByRole("radio", { name: /Dosan PC 2/ })).toBeChecked();
      expect(screen.queryByText(/이 매장에 같은 이름의 PC가 있습니다/)).not.toBeInTheDocument();
    });

    it("proposes a PC name without doubled spaces for an existing store whose name has stray whitespace", async () => {
      getStoreDetail.mockResolvedValue(detail("s1"));
      seedProgress({
        ...seedBase(),
        step: "pc",
        store: { ...seedBase().store, choice: { kind: "existing", storeId: "s1", storeName: " 코스타  메사 " } },
      });
      renderWizard();
      await resume();

      await waitFor(() => expect(screen.getByLabelText(/PC 이름/)).toHaveValue("코스타 메사 PC 1"));
    });

    it("pre-fills the computer name when the host reports one (S2)", async () => {
      hostname.mockResolvedValue("KIOSK-07");
      atPc([]);
      renderWizard();
      await resume();

      await waitFor(() => expect(screen.getByLabelText(/PC 이름/)).toHaveValue("KIOSK-07"));
      expect(screen.getByText("컴퓨터 이름으로 미리 채웠습니다. 그대로 써도 됩니다.")).toBeInTheDocument();
    });

    it("a blank name is flagged", async () => {
      atPc([]);
      renderWizard();
      await resume();
      const input = await screen.findByLabelText(/PC 이름/);
      await waitFor(() => expect(input).toHaveValue("Dosan PC 1"));
      fireEvent.change(input, { target: { value: " " } });
      fireEvent.click(screen.getByRole("button", { name: "다음" }));

      expect(screen.getByText("PC 이름을 넣어 주십시오.")).toBeInTheDocument();
    });
  });

  describe("5 · devices", () => {
    function atDevices(objects: { objectId: string; objectName: string }[], devices: { id: number; name: string }[]) {
      useSavedDevicesStore.setState({ list: { version: 1, savedAt: "", devices: devices.map((d) => ({ ...d, note: null })) }, loaded: true });
      getStoreDetail.mockResolvedValue(detail("s1", [{ pcId: "p1", pcName: "PC", swVersion: null, objects }]));
      seedProgress({
        ...seedBase(),
        step: "devices",
        store: { ...seedBase().store, choice: { kind: "existing", storeId: "s1", storeName: "Dosan" } },
        pc: { choice: { kind: "existing", pcId: "p1", pcName: "PC", rename: "PC" } },
      });
    }

    it("no devices → empty state with a way to find them and 나중에 연결하고 다음", async () => {
      atDevices([], []);
      renderWizard();
      await resume();

      expect(await screen.findByText("아직 찾은 장치가 없습니다")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "장치 찾으러 가기" })).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "나중에 연결하고 다음" }));
      expect(await heading("이대로 등록하시겠습니까?")).toBeInTheDocument();
    });

    it("pre-pairs by name, releases the other device when an object is picked twice, and lists server-only objects", async () => {
      atDevices(
        [
          { objectId: "o-arm", objectName: "arm" },
          { objectId: "o-spare", objectName: "Spare" },
        ],
        [
          { id: 1, name: "Arm" },
          { id: 2, name: "Head" },
        ],
      );
      renderWizard();
      await resume();

      // Head is left unlinked, so the line names only the paired device and never says 모두.
      expect(await screen.findByText("1대는 기존 오브제와 미리 짝지었습니다.")).toBeInTheDocument();
      expect(screen.getByLabelText("Arm의 서버 오브제")).toHaveValue("obj:o-arm");
      expect(screen.getByLabelText("Head의 서버 오브제")).toHaveValue("none");
      expect(screen.getByRole("button", { name: "연결할 장치가 없는 서버 오브제 1개" })).toBeInTheDocument();

      fireEvent.change(screen.getByLabelText("Head의 서버 오브제"), { target: { value: "obj:o-arm" } });
      expect(screen.getByText("장치 1의 연결을 해제했습니다.")).toBeInTheDocument();
      expect(screen.getByLabelText("Arm의 서버 오브제")).toHaveValue("none");
    });

    it("summary: mixed pairing and creation names both counts", async () => {
      atDevices([{ objectId: "o-arm", objectName: "arm" }], [
        { id: 1, name: "Arm" },
        { id: 2, name: "Head" },
      ]);
      renderWizard();
      await resume();
      await screen.findByText("1대는 기존 오브제와 미리 짝지었습니다.");

      fireEvent.change(screen.getByLabelText("Head의 서버 오브제"), { target: { value: "create" } });
      expect(screen.getByText("1대는 기존 오브제와 미리 짝지었습니다. 1대는 새로 만듭니다.")).toBeInTheDocument();
    });

    it("summary: a PC with no objects creates every device, with no zero-count clause", async () => {
      atDevices([], [
        { id: 1, name: "Arm" },
        { id: 2, name: "Head" },
      ]);
      renderWizard();
      await resume();

      expect(await screen.findByText("장치 2대를 새 오브제로 만듭니다.")).toBeInTheDocument();
      expect(screen.queryByText(/0대/)).not.toBeInTheDocument();
    });

    it("summary: every device pre-paired says 모두, with no zero-count clause", async () => {
      atDevices(
        [
          { objectId: "o-arm", objectName: "arm" },
          { objectId: "o-head", objectName: "head" },
        ],
        [
          { id: 1, name: "Arm" },
          { id: 2, name: "Head" },
        ],
      );
      renderWizard();
      await resume();

      expect(await screen.findByText("장치 2대를 기존 오브제와 미리 짝지었습니다.")).toBeInTheDocument();
      expect(screen.queryByText(/0대/)).not.toBeInTheDocument();
    });

    describe("새로 만들기 objet name", () => {
      it("labels the option 새로 만들기… and prefills the name: the saved name, else 장치 {id} for an unnamed device", async () => {
        atDevices([], [{ id: 2, name: "Glossy Head" }]);
        useDeviceStore.setState({ devices: { 1: makeDevice({ id: 1, name: "" }) }, order: [1] });
        renderWizard();
        await resume();

        const select = await screen.findByLabelText("장치 1의 서버 오브제");
        expect(select).toHaveValue("create");
        expect(within(select).getByRole("option", { name: "새로 만들기…" })).toBeInTheDocument();
        expect(screen.queryByRole("option", { name: /"/ })).not.toBeInTheDocument();
        expect(await screen.findByLabelText("장치 1의 새 오브제 이름")).toHaveValue("장치 1");
        expect(screen.getByLabelText("Glossy Head의 새 오브제 이름")).toHaveValue("Glossy Head");

        // 연결 안 함 hides the box; 새로 만들기 brings it back with the same name.
        fireEvent.change(screen.getByLabelText("Glossy Head의 서버 오브제"), { target: { value: "none" } });
        expect(screen.queryByLabelText("Glossy Head의 새 오브제 이름")).not.toBeInTheDocument();
        fireEvent.change(screen.getByLabelText("Glossy Head의 서버 오브제"), { target: { value: "create" } });
        expect(screen.getByLabelText("Glossy Head의 새 오브제 이름")).toHaveValue("Glossy Head");
      });

      it("a blank name is flagged under the box and blocks 다음; a real name moves on and review lists it", async () => {
        atDevices([], [{ id: 1, name: "" }, { id: 2, name: "Head" }]);
        renderWizard();
        await resume();

        const box = await screen.findByLabelText("장치 1의 새 오브제 이름");
        expect(box).toHaveValue("장치 1");
        expect(box).toHaveAttribute("aria-invalid", "false");
        fireEvent.change(box, { target: { value: "   " } });
        expect(box).toHaveAttribute("aria-invalid", "true");
        expect(box).toHaveAccessibleDescription("오브제 이름을 입력해 주십시오.");
        const next = screen.getByRole("button", { name: "다음" });
        expect(next).toBeDisabled();
        fireEvent.click(next);
        fireEvent.keyDown(box, { key: "Enter" });
        expect(screen.getByRole("heading", { level: 2, name: "매장 장치를 서버에 연결합니다" })).toBeInTheDocument();

        fireEvent.change(box, { target: { value: "  Left arm " } });
        expect(box).toHaveAttribute("aria-invalid", "false");
        expect(screen.queryByText("오브제 이름을 입력해 주십시오.")).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole("button", { name: "다음" }));
        expect(await heading("이대로 등록하시겠습니까?")).toBeInTheDocument();
        expect(screen.getByText("새로 만들 오브제: Left arm, Head")).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "등록하기" })).toBeEnabled();
      });

      it("a name an objet on this PC already has, or another row's new name, is flagged and blocks 다음", async () => {
        atDevices([{ objectId: "o-arm", objectName: "Arm 01" }], [{ id: 1, name: "Head" }, { id: 2, name: "Tail" }]);
        renderWizard();
        await resume();

        fireEvent.change(await screen.findByLabelText("Head의 서버 오브제"), { target: { value: "create" } });
        const head = await screen.findByLabelText("Head의 새 오브제 이름");
        fireEvent.change(head, { target: { value: "arm-01" } });
        expect(head).toHaveAccessibleDescription("이 PC에 같은 이름의 오브제가 이미 있습니다. 그 오브제와 연결하거나 다른 이름을 입력해 주십시오.");
        expect(screen.getByRole("button", { name: "다음" })).toBeDisabled();

        fireEvent.change(head, { target: { value: "Glossy" } });
        fireEvent.change(screen.getByLabelText("Tail의 서버 오브제"), { target: { value: "create" } });
        const tail = await screen.findByLabelText("Tail의 새 오브제 이름");
        fireEvent.change(tail, { target: { value: " GLOSSY" } });
        expect(tail).toHaveAccessibleDescription("다른 장치에 같은 새 오브제 이름을 쓰고 있습니다. 다른 이름을 입력해 주십시오.");
        expect(head).toHaveAttribute("aria-invalid", "false");
        expect(screen.getByRole("button", { name: "다음" })).toBeDisabled();

        fireEvent.change(tail, { target: { value: "Glossy 2" } });
        expect(screen.getByRole("button", { name: "다음" })).toBeEnabled();
      });
    });

    it("summary: no line at all when every device is 연결 안 함", async () => {
      atDevices([{ objectId: "o-spare", objectName: "Spare" }], [{ id: 1, name: "Arm" }]);
      renderWizard();
      await resume();

      expect(await screen.findByLabelText("Arm의 서버 오브제")).toHaveValue("none");
      expect(screen.queryByText(/미리 짝지었습니다|만듭니다/)).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "나중에 연결하고 다음" })).toBeInTheDocument();
    });
  });

  describe("6 · review, register, done", () => {
    function readyToRegister(): WizardState {
      return {
        ...seedBase(),
        step: "review",
        store: { ...seedBase().store, choice: { kind: "new", name: "Seongsu", address: "Seoul", timezone: "Asia/Seoul", lat: "", lng: "" } },
        pc: { choice: { kind: "new", name: "Counter" } },
        devices: {
          rows: {
            "1": { name: "Arm", target: { kind: "create" }, touched: false },
            "2": { name: "Head", target: { kind: "create" }, touched: false },
          },
          suggested: true,
          released: null,
        },
        // The pre-existing runs below connect right away; the default (register only) has its own tests.
        finish: "connectNow",
      };
    }

    beforeEach(() => {
      createStore.mockResolvedValue({ id: "store-new", storeName: "Seongsu" });
      createPc.mockResolvedValue({ storeId: "store-new", pcId: "pc-new" });
      createObject.mockResolvedValueOnce({ objectId: "obj-1" }).mockResolvedValueOnce({ objectId: "obj-2" });
    });

    it("registers in order: store → PC → objects → save → check, then the done screen", async () => {
      seedProgress(readyToRegister());
      renderWizard();
      await resume();
      expect(await heading("이대로 등록하시겠습니까?")).toBeInTheDocument();
      // Only create rows → a single clause, no "0대".
      expect(screen.getByText("새 오브제 2개 만들기")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "등록하기" }));

      expect(await heading("연결이 끝났습니다")).toBeInTheDocument();
      const order = [createStore, createPc, createObject, saveQuiet, connTest].map((mock) => mock.mock.invocationCallOrder[0]);
      expect([...order].sort((a, b) => a - b)).toEqual(order);
      expect(createObject).toHaveBeenCalledTimes(2);
      expect(createPc).toHaveBeenCalledWith("store-new", { pcName: "Counter", swVersion: "1.1.20" });
      expect(saveQuiet).toHaveBeenLastCalledWith(
        expect.objectContaining({
          storeId: "store-new",
          pcId: "pc-new",
          storeName: "Seongsu",
          isSyncEnabled: true,
          deviceObjectMappings: [
            { deviceId: 1, objectId: "obj-1" },
            { deviceId: 2, objectId: "obj-2" },
          ],
        }),
      );
      expect(connTest).toHaveBeenLastCalledWith(null);
      // The new store's region becomes the PING default once, right at assignment.
      expect(applyRegionDefault).toHaveBeenCalledTimes(1);
      expect(applyRegionDefault).toHaveBeenCalledWith({ storeId: "store-new", fallbackCountry: "KR" });
      expect(screen.getByText("✓ 서버 연결 정상")).toBeInTheDocument();
      expect(screen.getByText("이 PC를 서버에 등록했습니다. 매장: 'Seongsu' · PC 이름: 'Counter'")).toBeInTheDocument();
      // A newly created store says so and names the default hours it got.
      expect(screen.getByText("서버에 새 매장을 만들었습니다: 'Seongsu'")).toBeInTheDocument();
      expect(screen.getByText(/기본 운영시간\(매일 09:00–18:00\)을 넣어 뒀습니다/)).toBeInTheDocument();
      expect(screen.getByRole("link", { name: "운영시간 맞추기" })).toHaveAttribute("href", "/setup/hours");
      expect(localStorage.getItem(STORAGE_KEY)).toBeNull();

      fireEvent.click(screen.getByRole("button", { name: "현황 보러 가기" }));
      expect(screen.getByLabelText("path")).toHaveTextContent("/dashboard");
    });

    it("progress saved before the name box existed registers with default names, never an empty one", async () => {
      seedProgress(readyToRegister());
      renderWizard();
      await resume();
      expect(await screen.findByText("새로 만들 오브제: 장치 1, 장치 2")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "등록하기" }));

      expect(await heading("연결이 끝났습니다")).toBeInTheDocument();
      expect(createObject.mock.calls.map((call) => call[2].objectName)).toEqual(["장치 1", "장치 2"]);
      expect(saveQuiet).toHaveBeenLastCalledWith(
        expect.objectContaining({
          serverObjects: [
            { objectId: "obj-1", objectName: "장치 1" },
            { objectId: "obj-2", objectName: "장치 2" },
          ],
        }),
      );
    });

    it("a rejected objet (HTTP 400) explains it, goes back to the devices step to fix the name, and the retry creates only the missing one", async () => {
      createObject.mockReset();
      createObject
        .mockResolvedValueOnce({ objectId: "obj-1" })
        .mockRejectedValueOnce('HTTP 400: {"message":"object_name rejected"}')
        .mockResolvedValueOnce({ objectId: "obj-2" });
      const state = readyToRegister();
      seedProgress({
        ...state,
        devices: {
          ...state.devices,
          rows: {
            "1": { ...state.devices.rows["1"], newName: "Arm" },
            "2": { ...state.devices.rows["2"], newName: "Head" },
          },
        },
      });
      renderWizard();
      await resume();
      fireEvent.click(await screen.findByRole("button", { name: "등록하기" }));

      expect(await heading("등록을 마치지 못했습니다")).toBeInTheDocument();
      expect(screen.getByText("서버가 입력값을 받아들이지 않았습니다")).toBeInTheDocument();
      expect(screen.getByText(/장치 연결 단계에서 오브제 이름을 확인한 뒤 다시 시도해 주십시오/)).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "자세히 보기" }));
      expect(screen.getByText(/object_name rejected/)).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "해당 단계로 가기" }));
      expect(await heading("매장 장치를 서버에 연결합니다")).toBeInTheDocument();
      fireEvent.change(await screen.findByLabelText("Head의 새 오브제 이름"), { target: { value: "Glossy Head" } });
      fireEvent.click(screen.getByRole("button", { name: "다음" }));
      expect(await heading("이대로 등록하시겠습니까?")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "등록하기" }));

      expect(await heading("연결이 끝났습니다")).toBeInTheDocument();
      expect(createObject).toHaveBeenCalledTimes(3);
      expect(createObject.mock.calls[2][2]).toMatchObject({ objectName: "Glossy Head" });
    });

    describe("new-store finish choice", () => {
      const registerOnlyDefault = (): WizardState => ({ ...readyToRegister(), finish: seedBase().finish });

      it("asks only for a new store, right above 등록하기, with 서버에 등록만 하고 마치기 preselected", async () => {
        seedProgress(registerOnlyDefault());
        renderWizard();
        await resume();
        expect(await heading("이대로 등록하시겠습니까?")).toBeInTheDocument();
        const group = screen.getByRole("radiogroup", { name: "등록이 끝나면 어떻게 하시겠습니까?" });
        const registerOnly = within(group).getByRole("radio", { name: /서버에 등록만 하고 마치기/ });
        const connectNow = within(group).getByRole("radio", { name: /방금 만든 매장·PC를 이 프로그램에 바로 연결하기/ });
        expect(registerOnly).toBeChecked();
        expect(connectNow).not.toBeChecked();
        expect(registerOnly).toHaveAccessibleDescription("이 프로그램의 매장·PC 설정과 장치 연결은 그대로 둡니다.");
        expect(connectNow).toHaveAccessibleDescription("이 프로그램이 새 매장·PC로 바뀌고, 장치 연결과 시간대 기본값이 적용됩니다.");
        // The summary says the devices are not applied, plus a note under the question.
        expect(screen.getByText("이번에는 장치 연결을 적용하지 않습니다")).toBeInTheDocument();
        expect(screen.queryByText("새 오브제 2개 만들기")).not.toBeInTheDocument();
        expect(screen.getByText(/앞 단계에서 고른 장치 연결은 지금 적용하지 않습니다/)).toBeInTheDocument();
        expect(screen.getByText(/이 프로그램의 설정은 바뀌지 않습니다/)).toBeInTheDocument();
        expect(screen.queryByRole("switch", { name: "서버 동기화 켜기" })).not.toBeInTheDocument();
        expect(screen.getByRole("button", { name: "등록하기" })).toBeInTheDocument();

        fireEvent.click(connectNow);
        expect(connectNow).toBeChecked();
        expect(screen.getByText("새 오브제 2개 만들기")).toBeInTheDocument();
        expect(screen.queryByText(/앞 단계에서 고른 장치 연결은/)).not.toBeInTheDocument();
        expect(screen.getByRole("switch", { name: "서버 동기화 켜기" })).toBeInTheDocument();
        expect(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}").finish).toBe("connectNow");
      });

      it("register only: creates the store and PC, but saves nothing locally, makes no objects, no region default, no check", async () => {
        useBackendSettingsStore.setState({ storeId: "old-store", storeName: "Old", pcId: "old-pc", pcName: "Old PC" });
        getSettings.mockResolvedValue(settings({ storeId: "old-store", storeName: "Old", pcId: "old-pc", pcName: "Old PC" }));
        seedProgress(registerOnlyDefault());
        renderWizard();
        await resume();
        fireEvent.click(await screen.findByRole("button", { name: "등록하기" }));

        expect(await heading("서버에 등록했습니다")).toBeInTheDocument();
        expect(createStore).toHaveBeenCalledTimes(1);
        expect(createPc).toHaveBeenCalledWith("store-new", { pcName: "Counter", swVersion: "1.1.20" });
        expect(saveQuiet).not.toHaveBeenCalled();
        expect(createObject).not.toHaveBeenCalled();
        expect(connTest).not.toHaveBeenCalled();
        expect(applyRegionDefault).not.toHaveBeenCalled();
        expect(useBackendSettingsStore.getState()).toMatchObject({ storeId: "old-store", pcId: "old-pc" });
        expect(localStorage.getItem(STORAGE_KEY)).toBeNull();

        expect(screen.getByText("매장: 'Seongsu' · PC 이름: 'Counter'")).toBeInTheDocument();
        expect(screen.getByText(/이 프로그램은 아직 연결하지 않았습니다\. 나중에 연결하려면 마법사를 다시 열고 이 매장을 고르십시오\./)).toBeInTheDocument();
        expect(screen.queryByRole("link", { name: "운영시간 맞추기" })).not.toBeInTheDocument();
        expect(screen.queryByRole("link", { name: "장치 연결 고치기" })).not.toBeInTheDocument();
        expect(screen.queryByText(/연결이 끝났습니다|서버 연결 정상/)).not.toBeInTheDocument();

        fireEvent.click(screen.getByRole("button", { name: "닫기" }));
        expect(screen.getByLabelText("path")).toHaveTextContent(/^\/setup\/server$/);
      });

      it("the progress list shows only the planned items", async () => {
        createPc.mockReturnValueOnce(new Promise(() => {}));
        seedProgress(registerOnlyDefault());
        renderWizard();
        await resume();
        fireEvent.click(await screen.findByRole("button", { name: "등록하기" }));

        await heading("등록하는 중입니다");
        const list = screen.getAllByRole("status").find((el) => el.tagName === "OL")!;
        const items = within(list).getAllByRole("listitem");
        expect(items.map((item) => item.textContent?.split("—")[0])).toEqual(["매장 만들기", "PC 등록"]);
      });

      it("connect now picked on review runs everything as before", async () => {
        seedProgress(registerOnlyDefault());
        renderWizard();
        await resume();
        fireEvent.click(await screen.findByRole("radio", { name: /바로 연결하기/ }));
        fireEvent.click(screen.getByRole("button", { name: "등록하기" }));

        expect(await heading("연결이 끝났습니다")).toBeInTheDocument();
        expect(createObject).toHaveBeenCalledTimes(2);
        expect(saveQuiet).toHaveBeenLastCalledWith(expect.objectContaining({ storeId: "store-new", pcId: "pc-new" }));
        expect(connTest).toHaveBeenCalled();
        expect(applyRegionDefault).toHaveBeenCalledWith({ storeId: "store-new", fallbackCountry: "KR" });
      });

      it("an existing store (even with a new PC) shows no question and connects", async () => {
        getStoreDetail.mockResolvedValue(detail("s1", []));
        seedProgress({ ...registerOnlyDefault(), store: { ...seedBase().store, choice: { kind: "existing", storeId: "s1", storeName: "Dosan" } } });
        renderWizard();
        await resume();
        expect(await heading("이대로 등록하시겠습니까?")).toBeInTheDocument();
        expect(screen.queryByRole("radiogroup", { name: "등록이 끝나면 어떻게 하시겠습니까?" })).not.toBeInTheDocument();
        expect(screen.getByText("등록하기를 누르면 아래 내용이 서버에 반영되고 이 PC에 저장됩니다.")).toBeInTheDocument();
        fireEvent.click(screen.getByRole("button", { name: "등록하기" }));

        expect(await heading("연결이 끝났습니다")).toBeInTheDocument();
        expect(saveQuiet).toHaveBeenCalled();
      });
    });

    it.each([
      [
        "matched + skipped",
        {
          "1": { name: "Arm", target: { kind: "object", objectId: "o-arm" }, touched: false },
          "2": { name: "Head", target: { kind: "object", objectId: "o-head" }, touched: false },
          "3": { name: "Tail", target: { kind: "none" }, touched: false },
        },
        "기존 오브제에 2대 연결 · 1대는 나중에",
      ],
      [
        "all three",
        {
          "1": { name: "Arm", target: { kind: "object", objectId: "o-arm" }, touched: false },
          "2": { name: "Head", target: { kind: "create" }, touched: false },
          "3": { name: "Tail", target: { kind: "none" }, touched: false },
        },
        "기존 오브제에 1대 연결 · 새 오브제 1개 만들기 · 1대는 나중에",
      ],
      ["no devices", {}, "연결할 장치 없음"],
    ] as const)("review devices row (%s) lists only non-zero clauses", async (_label, rows, text) => {
      seedProgress({ ...readyToRegister(), devices: { rows: rows as WizardState["devices"]["rows"], suggested: true, released: null } });
      renderWizard();
      await resume();
      expect(await heading("이대로 등록하시겠습니까?")).toBeInTheDocument();
      expect(screen.getByText(text)).toBeInTheDocument();
      expect(screen.queryByText(/0대|0개/)).not.toBeInTheDocument();
    });

    it("review store row for a new store shows country, address, time zone, coordinates and default hours", async () => {
      const base = readyToRegister();
      seedProgress({
        ...base,
        store: {
          ...base.store,
          choice: { kind: "new", name: "Seongsu", address: " 서울 성동구 아차산로 1 ", timezone: "Asia/Seoul", lat: "37.5446", lng: "127.0557" },
        },
      });
      renderWizard();
      await resume();
      expect(await heading("이대로 등록하시겠습니까?")).toBeInTheDocument();
      expect(screen.getByText(/^Seongsu — 새로 만듭니다 \(대한민국\)$/)).toBeInTheDocument();
      expect(screen.getByText("서울 성동구 아차산로 1")).toBeInTheDocument();
      expect(
        screen.getByText("시간대 Asia/Seoul · 위도 37.5446, 경도 127.0557 · 기본 운영시간 매일 09:00–18:00"),
      ).toBeInTheDocument();
      expect(screen.queryByText(/기존 매장/)).not.toBeInTheDocument();
    });

    it.each([
      ["no coordinates", { timezone: "Asia/Seoul", lat: "", lng: "" }, "시간대 Asia/Seoul · 기본 운영시간 매일 09:00–18:00"],
      ["latitude only", { timezone: "Asia/Seoul", lat: "37.5", lng: " " }, "시간대 Asia/Seoul · 위도 37.5 · 기본 운영시간 매일 09:00–18:00"],
    ])("review store row for a new store (%s) leaves out absent parts", async (_label, optional, details) => {
      const base = readyToRegister();
      seedProgress({ ...base, store: { ...base.store, choice: { kind: "new", name: "Seongsu", address: "Seoul", ...optional } } });
      renderWizard();
      await resume();
      expect(await heading("이대로 등록하시겠습니까?")).toBeInTheDocument();
      expect(screen.getByText(details)).toBeInTheDocument();
      expect(screen.queryByText(/시간대\s*·|위도\s*,|경도\s*·|위도 0|경도 0/)).not.toBeInTheDocument();
    });

    it.each(["-7", ""])("a restored draft whose time zone is %j is reviewed and registered with a catalog id", async (timezone) => {
      vi.stubEnv("TZ", "Asia/Tokyo");
      const base = readyToRegister();
      seedProgress({
        ...base,
        store: { ...base.store, choice: { kind: "new", name: "Seongsu", address: "Seoul", timezone, lat: "", lng: "" } },
      });
      renderWizard();
      await resume();
      expect(await heading("이대로 등록하시겠습니까?")).toBeInTheDocument();
      expect(screen.getByText("시간대 Asia/Tokyo · 기본 운영시간 매일 09:00–18:00")).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "등록하기" }));

      await waitFor(() => expect(createStore).toHaveBeenCalledWith(expect.objectContaining({ timezone: "Asia/Tokyo" })));
      vi.unstubAllEnvs();
    });

    it("review store row for an existing store stays a single 기존 매장 line", async () => {
      getStoreDetail.mockResolvedValue(detail("s1", []));
      seedProgress({ ...readyToRegister(), store: { ...seedBase().store, choice: { kind: "existing", storeId: "s1", storeName: "Dosan" } } });
      renderWizard();
      await resume();
      expect(await heading("이대로 등록하시겠습니까?")).toBeInTheDocument();
      expect(screen.getByText("Dosan — 기존 매장")).toBeInTheDocument();
      expect(screen.queryByText(/기본 운영시간|새로 만듭니다/)).not.toBeInTheDocument();
    });

    it("done screen for an existing store does not glue a particle to the PC name and does not claim a new store", async () => {
      getStoreDetail.mockResolvedValue(detail("s1", []));
      seedProgress({
        ...readyToRegister(),
        store: { ...seedBase().store, choice: { kind: "existing", storeId: "s1", storeName: "Dosan" } },
        pc: { choice: { kind: "new", name: "TEST" } },
      });
      renderWizard();
      await resume();
      fireEvent.click(await screen.findByRole("button", { name: "등록하기" }));

      expect(await heading("연결이 끝났습니다")).toBeInTheDocument();
      expect(createStore).not.toHaveBeenCalled();
      expect(screen.getByText("이 PC를 서버에 등록했습니다. 매장: 'Dosan' · PC 이름: 'TEST'")).toBeInTheDocument();
      expect(screen.queryByText(/\(으\)로|TEST으로/)).not.toBeInTheDocument();
      expect(screen.queryByText(/새 매장을 만들|기본 운영시간/)).not.toBeInTheDocument();
    });

    it("while registering no 나중에 하기 button is in the accessibility tree and Esc does not leave", async () => {
      createStore.mockReturnValueOnce(new Promise(() => {}));
      seedProgress(readyToRegister());
      renderWizard();
      await resume();
      fireEvent.click(await screen.findByRole("button", { name: "등록하기" }));

      const h2 = await heading("등록하는 중입니다");
      expect(screen.getByText("6 / 6단계 · 등록")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "나중에 하기" })).toBeNull();
      // The width placeholder stays out of the accessibility tree and the tab order.
      const placeholder = screen.getByText("나중에 하기").closest("button");
      expect(placeholder).toHaveAttribute("aria-hidden", "true");
      expect(placeholder).toHaveAttribute("tabindex", "-1");
      expect(placeholder).toBeDisabled();

      fireEvent.keyDown(h2, { key: "Escape" });
      expect(screen.getByLabelText("path")).toHaveTextContent(/^\/setup\/server\/connect$/);
      expect(h2).toBeInTheDocument();
    });

    it("a 409 on the PC keeps the created store; 다시 시도 does not create it again — even after a restart", async () => {
      createPc.mockRejectedValueOnce('{"errorCode":"CONFLICT","message":"duplicate pc"}');
      seedProgress(readyToRegister());
      const first = renderWizard();
      await resume();
      fireEvent.click(await screen.findByRole("button", { name: "등록하기" }));

      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent("같은 이름이 이미 서버에 있습니다");
      expect(alert).toHaveTextContent("예전 등록을 이어 쓰거나 이름을 바꿔 주십시오.");
      expect(screen.getByText("이미 만들어진 항목(매장)은 그대로 두고 이어서 진행합니다.")).toBeInTheDocument();
      expect(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}").created.storeId).toBe("store-new");

      // App restart: the resumed run skips the store.
      first.unmount();
      renderWizard();
      await resume();
      fireEvent.click(await screen.findByRole("button", { name: "등록하기" }));

      expect(await heading("연결이 끝났습니다")).toBeInTheDocument();
      expect(createStore).toHaveBeenCalledTimes(1);
      expect(createPc).toHaveBeenCalledTimes(2);
    });

    it.each([
      ['{"errorCode":"UNAUTHORIZED"}', "API 키가 맞지 않습니다"],
      ["operation timed out", "서버 응답이 너무 늦습니다"],
      ["<html>500 Internal Server Error</html>", "서버에 일시적인 문제가 있습니다"],
      ["400 Bad Request", "서버가 입력값을 받아들이지 않았습니다"],
    ])("a store-creation failure %j explains itself (%s)", async (raw, title) => {
      createStore.mockRejectedValueOnce(raw);
      seedProgress(readyToRegister());
      renderWizard();
      await resume();
      fireEvent.click(await screen.findByRole("button", { name: "등록하기" }));

      expect(await screen.findByRole("alert")).toHaveTextContent(title);
      expect(createPc).not.toHaveBeenCalled();
    });

    it("a failed final check still finishes, with a caution line", async () => {
      connTest.mockResolvedValue(report({ Sync: { status: "Warn", code: "SyncDisabled" } }, "Warn"));
      seedProgress(readyToRegister());
      renderWizard();
      await resume();
      fireEvent.click(await screen.findByRole("button", { name: "등록하기" }));

      expect(await heading("연결이 끝났습니다")).toBeInTheDocument();
      expect(screen.getByText(/연결은 됐지만 확인이 필요한 항목이 있습니다/)).toBeInTheDocument();
    });

    it("바꾸기 jumps to that screen and 다음 comes back to review", async () => {
      seedProgress(readyToRegister());
      renderWizard();
      await resume();
      await heading("이대로 등록하시겠습니까?");
      fireEvent.click(screen.getByRole("button", { name: "이 PC 바꾸기" }));

      expect(await heading("이 PC를 어떤 이름으로 등록하시겠습니까?")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "다음" }));
      expect(await heading("이대로 등록하시겠습니까?")).toBeInTheDocument();
    });

    it("이전 keeps everything entered", async () => {
      seedProgress(readyToRegister());
      renderWizard();
      await resume();
      await heading("이대로 등록하시겠습니까?");
      fireEvent.click(screen.getByRole("button", { name: "이전" }));

      expect(await heading("매장 장치를 서버에 연결합니다")).toBeInTheDocument();
      expect(screen.getByLabelText("Arm의 서버 오브제")).toHaveValue("create");
    });
  });

  describe("devices-only fix-up", () => {
    it("saves just the mappings, offers no 새로 만들기, and returns to the status card", async () => {
      getSettings.mockResolvedValue(
        settings({ storeId: "s1", pcId: "p1", serverObjects: [{ objectId: "o1", objectName: "Arm" }], deviceObjectMappings: [] }),
      );
      useSavedDevicesStore.setState({ list: { version: 1, savedAt: "", devices: [{ id: 3, name: "Arm", note: null }] }, loaded: true });
      renderWizard("/setup/server/connect?step=devices");

      expect(await heading("매장 장치를 서버에 연결합니다")).toBeInTheDocument();
      expect(screen.queryByText("1 / 6단계", { exact: false })).not.toBeInTheDocument();
      const select = screen.getByLabelText("Arm의 서버 오브제");
      expect(select).toHaveValue("obj:o1");
      expect(within(select).queryByText(/새로 만들기/)).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "저장" }));

      await waitFor(() => expect(screen.getByLabelText("path")).toHaveTextContent(/^\/setup\/server$/));
      expect(saveQuiet).toHaveBeenCalledWith(expect.objectContaining({ storeId: "s1", deviceObjectMappings: [{ deviceId: 3, objectId: "o1" }] }));
      expect(createObject).not.toHaveBeenCalled();
    });

    it("rows read \"<name> (ID n)\" by the display rule, and saving writes the linked objet name into the saved list", async () => {
      getSettings.mockResolvedValue(
        settings({
          storeId: "s1",
          pcId: "p1",
          serverObjects: [{ objectId: "o1", objectName: "글로시헤드 LLM" }],
          deviceObjectMappings: [{ deviceId: 1, objectId: "o1" }],
        }),
      );
      useSavedDevicesStore.setState({
        list: {
          version: 1,
          savedAt: "",
          devices: [
            { id: 1, name: "Device 1", note: "memo" },
            { id: 2, name: "Device 2", note: null },
          ],
        },
        loaded: true,
      });
      // A scan that found device 2 unnamed must not hide its saved entry's fallback.
      useDeviceStore.setState({ devices: { 2: makeDevice({ id: 2, name: "" }) }, order: [2] });
      const written = {
        version: 1,
        savedAt: "",
        devices: [
          { id: 1, name: "글로시헤드 LLM", note: "memo" },
          { id: 2, name: "Device 2", note: null },
        ],
      };
      vi.mocked(savedDevicesSave).mockResolvedValue(written);
      renderWizard("/setup/server/connect?step=devices");

      expect(await heading("매장 장치를 서버에 연결합니다")).toBeInTheDocument();
      expect(screen.getByText("글로시헤드 LLM (ID 1)")).toBeInTheDocument();
      expect(screen.getByText("장치 2 (ID 2)")).toBeInTheDocument();
      expect(screen.queryByText(/ · /)).not.toBeInTheDocument();
      expect(screen.getByLabelText("글로시헤드 LLM의 서버 오브제")).toHaveValue("obj:o1");
      fireEvent.click(screen.getByRole("button", { name: "저장" }));

      await waitFor(() => expect(screen.getByLabelText("path")).toHaveTextContent(/^\/setup\/server$/));
      expect(savedDevicesSave).toHaveBeenCalledWith([
        { id: 1, name: "글로시헤드 LLM", note: "memo" },
        { id: 2, name: "Device 2", note: null },
      ]);
      expect(useSavedDevicesStore.getState().list).toEqual(written);
    });

    it("a failed saved-list write does not fail the save", async () => {
      getSettings.mockResolvedValue(
        settings({ storeId: "s1", pcId: "p1", serverObjects: [{ objectId: "o1", objectName: "Objet" }], deviceObjectMappings: [{ deviceId: 3, objectId: "o1" }] }),
      );
      useSavedDevicesStore.setState({ list: { version: 1, savedAt: "", devices: [{ id: 3, name: "Arm", note: null }] }, loaded: true });
      vi.mocked(savedDevicesSave).mockRejectedValue(new Error("disk full"));
      renderWizard("/setup/server/connect?step=devices");

      await heading("매장 장치를 서버에 연결합니다");
      fireEvent.click(screen.getByRole("button", { name: "저장" }));

      await waitFor(() => expect(screen.getByLabelText("path")).toHaveTextContent(/^\/setup\/server$/));
      expect(savedDevicesSave).toHaveBeenCalledWith([{ id: 3, name: "Objet", note: null }]);
    });
  });

});
