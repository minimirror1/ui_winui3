import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useReducer } from "react";
import { backendGetStoreDetail, backendGetStoreList } from "@/ipc/backend";
import type { BackendStoreDetailDto } from "@/ipc/BackendStoreDetailDto";
import type { BackendStoreSummaryDto } from "@/ipc/BackendStoreSummaryDto";
import { backendSettingsInitialState, useBackendSettingsStore } from "@/stores/backendSettingsStore";
import { deferred } from "@/test/fixtures";
import { DEFAULT_BASE_URL } from "../constants";
import { initialState, reducer, type WizardEvent, type WizardState } from "../machine";
import { StoreStep } from "./StoreStep";

vi.mock("@/ipc/backend", () => ({
  backendGetStoreList: vi.fn(),
  backendGetStoreDetail: vi.fn(),
}));
vi.mock("@tauri-apps/plugin-clipboard-manager", () => ({ writeText: vi.fn().mockResolvedValue(undefined) }));

const getStoreList = vi.mocked(backendGetStoreList);
const getStoreDetail = vi.mocked(backendGetStoreDetail);

const STORES: BackendStoreSummaryDto[] = [
  { storeId: "s1", storeName: "Dosan", countryCode: "KR" },
  { storeId: "s2", storeName: "Hongdae", countryCode: "KR" },
  { storeId: "s3", storeName: "Seongsu", countryCode: "KR" },
];

function detail(storeId: string, pcCount = 0): BackendStoreDetailDto {
  const pcs = Array.from({ length: pcCount }, (_, i) => ({ pcId: `${storeId}-pc${i}`, pcName: `PC ${i}`, swVersion: null, objects: [] }));
  return {
    storeId,
    storeName: storeId,
    countryCode: "KR",
    pcs,
    address: null,
    latitude: null,
    longitude: null,
    timezone: null,
  };
}

function storeState(overrides: Partial<WizardState> = {}): WizardState {
  const base = initialState({ mode: "full", baseUrl: DEFAULT_BASE_URL, country: "KR", syncEnabled: true, apiKeyPresent: true });
  return { ...base, step: "store", ...overrides };
}

const events: WizardEvent[] = [];
const onBack = vi.fn();
const onLater = vi.fn();

/** The real reducer behind the step, so the step sees its own dispatches; the current step is exposed. */
function Harness({ seed }: { seed: WizardState }) {
  const [state, dispatch] = useReducer(reducer, seed);
  return (
    <>
      <StoreStep
        state={state}
        dispatch={(event) => {
          events.push(event);
          dispatch(event);
        }}
        onBack={onBack}
        onLater={onLater}
        env={{ pingTimeZoneId: "Asia/Seoul" }}
      />
      <output aria-label="step">{state.step}</output>
    </>
  );
}

function renderStep(seed = storeState()) {
  return render(<Harness seed={seed} />);
}

const option = (name: RegExp) => screen.findByRole("option", { name });
const primary = () => document.querySelector<HTMLButtonElement>("[data-wizard-primary]")!;
const step = () => screen.getByRole("status", { name: "step" }).textContent;
const eventTypes = () => events.map((event) => event.type);

beforeEach(() => {
  events.length = 0;
  vi.clearAllMocks();
  useBackendSettingsStore.setState(backendSettingsInitialState);
  getStoreList.mockResolvedValue(STORES);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("StoreStep — list", () => {
  it("shows a loading line while the country's list is on its way, then the stores as options", async () => {
    const list = deferred<BackendStoreSummaryDto[]>();
    getStoreList.mockReturnValueOnce(list.promise);
    renderStep();

    expect(screen.getByText("매장 목록을 불러오는 중…")).toBeInTheDocument();
    expect(getStoreList).toHaveBeenCalledWith("KR");
    await act(async () => list.resolve(STORES));

    const listbox = screen.getByRole("listbox", { name: "매장 목록" });
    expect(within(listbox).getAllByRole("option").map((o) => o.textContent)).toEqual(["Dosan", "Hongdae", "Seongsu"]);
    expect(screen.queryByText("매장 목록을 불러오는 중…")).not.toBeInTheDocument();
    expect(primary()).toHaveTextContent("이 매장으로 계속");
    expect(primary()).toBeEnabled();
  });

  it("picking another country in the 나라 field loads that country's stores", async () => {
    renderStep();
    await option(/Dosan/);
    getStoreList.mockResolvedValueOnce([{ storeId: "j1", storeName: "Ginza", countryCode: "JP" }]);

    const country = screen.getByRole("combobox", { name: "나라" });
    fireEvent.change(country, { target: { value: "japan" } });
    fireEvent.keyDown(country, { key: "ArrowDown" });
    fireEvent.keyDown(country, { key: "Enter" });

    expect(await option(/Ginza/)).toBeInTheDocument();
    expect(getStoreList).toHaveBeenLastCalledWith("JP");
    expect(screen.queryByRole("option", { name: /Dosan/ })).not.toBeInTheDocument();
    expect(events).toContainEqual({ type: "STORE_COUNTRY", country: "JP" });
  });

  it("search ignores case and spaces; no match says so and offers only 새 매장 만들기", async () => {
    renderStep();
    await option(/Dosan/);
    const search = screen.getByLabelText("매장 검색");

    fireEvent.change(search, { target: { value: "HONG dae" } });
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["Hongdae"]);

    fireEvent.change(search, { target: { value: "Busan" } });
    expect(screen.getByText('"Busan" 검색 결과가 없습니다.')).toBeInTheDocument();
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(primary()).toHaveTextContent("새 매장 만들기");
  });

  it("an empty country names it and makes 새 매장 만들기 the primary", async () => {
    getStoreList.mockResolvedValue([]);
    renderStep();

    expect(await screen.findByText("대한민국에는 아직 등록된 매장이 없습니다")).toBeInTheDocument();
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(primary()).toHaveTextContent("새 매장 만들기");
  });

  it("a failed list shows a friendly Korean block; 다시 시도 asks again", async () => {
    getStoreList.mockRejectedValueOnce("500 Internal Server Error");
    renderStep();

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("서버에 일시적인 문제가 있습니다");
    fireEvent.click(within(alert).getByRole("button", { name: "다시 시도" }));

    expect(await option(/Dosan/)).toBeInTheDocument();
    expect(getStoreList).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("offline: the offline block, no call", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    renderStep();

    expect(await screen.findByRole("alert")).toHaveTextContent("이 PC가 인터넷에 연결돼 있지 않습니다");
    expect(getStoreList).not.toHaveBeenCalled();
  });

  it("a 401 on the list offers 키 다시 입력, which goes back to the key step", async () => {
    getStoreList.mockRejectedValueOnce("401 Unauthorized");
    renderStep();

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("API 키가 맞지 않습니다");
    fireEvent.click(within(alert).getByRole("button", { name: "키 다시 입력" }));

    expect(step()).toBe("key");
  });
});

describe("StoreStep — selection and detail", () => {
  it("clicking a store selects it, fetches its detail and shows its PC count", async () => {
    getStoreDetail.mockResolvedValue(detail("s2", 2));
    renderStep();
    const hongdae = await option(/Hongdae/);

    fireEvent.click(hongdae);

    expect(hongdae).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("option", { name: /Dosan/ })).toHaveAttribute("aria-selected", "false");
    expect(screen.getByRole("listbox")).toHaveAttribute("aria-activedescendant", hongdae.id);
    expect(getStoreDetail).toHaveBeenCalledWith("s2");
    expect(await within(hongdae).findByText("PC 2대 등록됨")).toBeInTheDocument();
  });

  it("a slow detail for a store left behind never shows under it (B10)", async () => {
    const slow = deferred<BackendStoreDetailDto>();
    getStoreDetail.mockReturnValueOnce(slow.promise).mockResolvedValueOnce(detail("s2", 1));
    renderStep();

    fireEvent.click(await option(/Dosan/));
    fireEvent.click(screen.getByRole("option", { name: /Hongdae/ }));
    expect(await screen.findByText("PC 1대 등록됨")).toBeInTheDocument();
    await act(async () => slow.resolve(detail("s1", 3)));

    expect(screen.queryByText("PC 3대 등록됨")).not.toBeInTheDocument();
    expect(screen.getByRole("option", { name: /Dosan/ })).toHaveTextContent(/^Dosan$/);
    expect(screen.getByRole("option", { name: /Hongdae/ })).toHaveAttribute("aria-selected", "true");
  });

  it("a slow failure for a store left behind shows no error (B10)", async () => {
    const slow = deferred<BackendStoreDetailDto>();
    getStoreDetail.mockReturnValueOnce(slow.promise).mockResolvedValueOnce(detail("s2"));
    renderStep();

    fireEvent.click(await option(/Dosan/));
    fireEvent.click(screen.getByRole("option", { name: /Hongdae/ }));
    await act(async () => slow.reject("500 Internal Server Error"));

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("이 매장으로 계속 is busy while the detail loads, then moves on with that store", async () => {
    const pending = deferred<BackendStoreDetailDto>();
    getStoreDetail.mockReturnValue(pending.promise);
    renderStep();
    fireEvent.click(await option(/Dosan/));

    fireEvent.click(primary());
    expect(primary()).toHaveTextContent("확인 중…");
    expect(primary()).toBeDisabled();
    await act(async () => pending.resolve(detail("s1")));

    expect(step()).toBe("pc");
    expect(eventTypes()).toEqual(["STORE_CHOICE", "STORE_DETAIL", "NEXT"]);
    expect(events[0]).toEqual({ type: "STORE_CHOICE", choice: { kind: "existing", storeId: "s1", storeName: "Dosan" } });
  });

  it("picking another store while 계속 waits does not move on with the first one", async () => {
    const first = deferred<BackendStoreDetailDto>();
    const never = () => new Promise<BackendStoreDetailDto>(() => {});
    // The click starts one fetch and 계속 another; only 계속's answer matters here.
    getStoreDetail.mockReturnValueOnce(never()).mockReturnValueOnce(first.promise).mockReturnValue(never());
    renderStep();
    fireEvent.click(await option(/Dosan/));
    fireEvent.click(primary());

    fireEvent.click(screen.getByRole("option", { name: /Hongdae/ }));
    await act(async () => first.resolve(detail("s1")));

    expect(step()).toBe("store");
    expect(events).toEqual([]);
    expect(primary()).toHaveTextContent("이 매장으로 계속");
  });

  it("without a pick, 계속 asks for one and calls nothing", async () => {
    renderStep();
    await option(/Dosan/);

    fireEvent.click(primary());

    expect(screen.getByRole("alert")).toHaveTextContent("목록에서 매장을 골라 주십시오.");
    // The hint is about the list: revealing it keeps the list in sight (data-wizard-error-anchor, t19-c26b).
    const list = screen.getByRole("listbox");
    expect(list).toHaveAttribute("data-wizard-error-anchor");
    expect(list.compareDocumentPosition(screen.getByRole("alert")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(getStoreDetail).not.toHaveBeenCalled();
    // Picking a store clears the hint.
    getStoreDetail.mockResolvedValue(detail("s1"));
    fireEvent.click(screen.getByRole("option", { name: /Dosan/ }));
    expect(screen.queryByText("목록에서 매장을 골라 주십시오.")).not.toBeInTheDocument();
    expect(await screen.findByText("PC 0대 등록됨")).toBeInTheDocument();
  });

  it("a failed detail shows the server block; 다시 시도 fetches again and continues", async () => {
    getStoreDetail.mockRejectedValueOnce("503 Service Unavailable").mockResolvedValueOnce(detail("s1"));
    renderStep();
    fireEvent.click(await option(/Dosan/));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("서버에 일시적인 문제가 있습니다");
    fireEvent.click(within(alert).getByRole("button", { name: "다시 시도" }));

    await waitFor(() => expect(step()).toBe("pc"));
    expect(getStoreDetail).toHaveBeenCalledTimes(2);
  });

  it("a store gone from the server (404) offers 목록 새로고침, which reloads the list and clears the pick", async () => {
    getStoreDetail.mockRejectedValueOnce("404 Not Found");
    renderStep();
    fireEvent.click(await option(/Dosan/));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("매장이 서버에서 지워졌을 수 있습니다");
    expect(within(alert).queryByRole("button", { name: "다시 시도" })).not.toBeInTheDocument();
    getStoreList.mockResolvedValueOnce(STORES.slice(1));
    fireEvent.click(within(alert).getByRole("button", { name: "목록 새로고침" }));

    await waitFor(() => expect(screen.queryByRole("option", { name: /Dosan/ })).not.toBeInTheDocument());
    expect(getStoreList).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getAllByRole("option").every((o) => o.getAttribute("aria-selected") === "false")).toBe(true);
  });

  it("preselects and pins the store this PC is registered to", async () => {
    useBackendSettingsStore.setState({ storeId: "s3" });
    renderStep();

    const first = (await screen.findAllByRole("option"))[0];
    expect(first).toHaveTextContent("Seongsu");
    expect(first).toHaveTextContent("현재 매장");
    await waitFor(() => expect(first).toHaveAttribute("aria-selected", "true"));
  });
});

describe("StoreStep — keyboard", () => {
  it("arrows move the selection within the list (clamped at both ends); Enter jumps to the primary button", async () => {
    getStoreDetail.mockImplementation(async (id) => detail(id));
    renderStep();
    await option(/Dosan/);
    const listbox = screen.getByRole("listbox", { name: "매장 목록" });
    const selected = () => within(listbox).getByRole("option", { selected: true });
    listbox.focus();

    fireEvent.keyDown(listbox, { key: "ArrowDown" });
    expect(selected()).toHaveTextContent("Dosan");
    expect(listbox).toHaveAttribute("aria-activedescendant", selected().id);

    fireEvent.keyDown(listbox, { key: "ArrowDown" });
    fireEvent.keyDown(listbox, { key: "ArrowDown" });
    fireEvent.keyDown(listbox, { key: "ArrowDown" });
    expect(selected()).toHaveTextContent("Seongsu");

    fireEvent.keyDown(listbox, { key: "ArrowUp" });
    expect(selected()).toHaveTextContent("Hongdae");
    expect(listbox).toHaveAttribute("aria-activedescendant", selected().id);
    expect(getStoreDetail).toHaveBeenLastCalledWith("s2");

    fireEvent.keyDown(listbox, { key: "Enter" });
    expect(document.activeElement).toBe(primary());
    expect(primary()).toHaveTextContent("이 매장으로 계속");
    await waitFor(() => expect(screen.getByRole("option", { name: /Hongdae/ })).toHaveTextContent("PC 0대 등록됨"));
  });

  it("arrows only walk the stores the search left", async () => {
    getStoreDetail.mockImplementation(async (id) => detail(id));
    renderStep();
    await option(/Dosan/);
    fireEvent.change(screen.getByLabelText("매장 검색"), { target: { value: "s" } });
    const listbox = screen.getByRole("listbox");
    expect(within(listbox).getAllByRole("option").map((o) => o.textContent)).toEqual(["Dosan", "Seongsu"]);

    fireEvent.keyDown(listbox, { key: "ArrowDown" });
    fireEvent.keyDown(listbox, { key: "ArrowDown" });

    expect(within(listbox).getByRole("option", { selected: true })).toHaveTextContent("Seongsu");
    await waitFor(() => expect(getStoreDetail).toHaveBeenLastCalledWith("s3"));
  });
});

describe("StoreStep — new store form", () => {
  it("opens from 새 매장 만들기 with the search filled in; 이전 closes it back to the list without leaving", async () => {
    renderStep();
    await option(/Dosan/);
    fireEvent.change(screen.getByLabelText("매장 검색"), { target: { value: "Busan" } });
    fireEvent.click(primary());

    expect(screen.getByRole("heading", { level: 2, name: "새 매장 정보를 입력해 주십시오" })).toBeInTheDocument();
    expect(screen.getByLabelText(/매장 이름/)).toHaveValue("Busan");
    expect(primary()).toHaveTextContent("새 매장으로 계속");

    fireEvent.click(screen.getByRole("button", { name: "이전" }));
    expect(screen.getByRole("heading", { level: 2, name: "이 PC가 놓인 매장을 골라 주십시오" })).toBeInTheDocument();
    expect(onBack).not.toHaveBeenCalled();
  });

  it("an incomplete draft is flagged and goes nowhere; a complete one becomes the store choice and moves on", async () => {
    getStoreList.mockResolvedValue([]);
    renderStep();
    await screen.findByText("대한민국에는 아직 등록된 매장이 없습니다");
    fireEvent.click(primary());

    fireEvent.click(primary());
    expect(screen.getAllByText("매장 이름을 넣어 주십시오.").length).toBeGreaterThan(0);
    expect(screen.getAllByText("주소를 넣어 주십시오.").length).toBeGreaterThan(0);
    expect(events).toEqual([]);

    fireEvent.change(screen.getByLabelText(/매장 이름/), { target: { value: " Busan " } });
    fireEvent.change(screen.getByLabelText(/주소/), { target: { value: "부산 해운대구" } });
    fireEvent.click(primary());

    expect(step()).toBe("pc");
    expect(events[0]).toMatchObject({ type: "STORE_CHOICE", choice: { kind: "new", name: "Busan", address: "부산 해운대구" } });
  });
});

describe("StoreStep — new store time zone", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  /** Opens the form on a PC set to `pcZone`, with a valid name and address typed in. */
  async function openForm(pcZone: string) {
    vi.stubEnv("TZ", pcZone);
    getStoreList.mockResolvedValue([]);
    renderStep();
    await screen.findByText("대한민국에는 아직 등록된 매장이 없습니다");
    fireEvent.click(primary());
    fireEvent.change(screen.getByLabelText(/매장 이름/), { target: { value: "Busan" } });
    fireEvent.change(screen.getByLabelText(/주소/), { target: { value: "부산" } });
    fireEvent.click(screen.getByRole("button", { name: /더 입력하기/ }));
    return screen.getByRole("combobox", { name: "시간대" });
  }

  const sentTimezone = () => {
    fireEvent.click(primary());
    const event = events.find((e) => e.type === "STORE_CHOICE");
    return event?.type === "STORE_CHOICE" && event.choice.kind === "new" ? event.choice.timezone : undefined;
  };

  it("is a picker: typed text is never the value, a picked zone's id is", async () => {
    const zone = await openForm("Asia/Tokyo");

    fireEvent.change(zone, { target: { value: "-7" } });
    fireEvent.blur(zone);
    expect(zone).toHaveValue("일본 (UTC+9)");

    fireEvent.change(zone, { target: { value: "new york" } });
    fireEvent.keyDown(zone, { key: "Enter" });
    // Enter picked the zone; it did not also submit the form.
    expect(events).toEqual([]);
    expect(sentTimezone()).toBe("America/New_York");
  });

  it.each([
    ["a catalog zone", "Europe/Paris", "Europe/Paris"],
    ["an ICU alias", "Asia/Calcutta", "Asia/Kolkata"],
    ["the catalog spelling of that alias", "Asia/Kolkata", "Asia/Kolkata"],
  ])("pre-fills this PC's zone: %s", async (_label, pcZone, expected) => {
    const zone = await openForm(pcZone);

    expect(zone).toHaveAccessibleDescription("이 PC의 시간대로 미리 채웠습니다.");
    expect(sentTimezone()).toBe(expected);
  });

  it.each(["UTC", "Etc/GMT-8"])("fills the app's PING zone and says so when the PC is on %s", async (pcZone) => {
    const zone = await openForm(pcZone);

    expect(zone).toHaveAccessibleDescription(/이 PC의 시간대가 목록에 없어/);
    expect(sentTimezone()).toBe("Asia/Seoul");
  });
});

describe("StoreStep — changing a store already created on the server", () => {
  const created = () =>
    storeState({
      store: {
        country: "KR",
        choice: { kind: "existing", storeId: "s1", storeName: "Dosan" },
        detail: detail("s1"),
        load: { status: "ok", ms: null },
        pendingChange: null,
      },
      created: { storeId: "s1", objectIds: {} },
    });

  it("asks first; 그대로 두기 keeps the created store and stays", async () => {
    getStoreDetail.mockResolvedValue(detail("s2"));
    renderStep(created());
    expect(await option(/Dosan/)).toHaveAttribute("aria-selected", "true");

    fireEvent.click(screen.getByRole("option", { name: /Hongdae/ }));
    fireEvent.click(primary());

    const dialog = await screen.findByRole("dialog", { name: "다른 매장으로 바꾸시겠습니까?" });
    expect(dialog).toHaveTextContent("'Dosan' 매장은 이미 서버에 만들어졌고, 바꿔도 그대로 남습니다.");
    fireEvent.click(within(dialog).getByRole("button", { name: "그대로 두기" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(step()).toBe("store");
    expect(eventTypes()).toEqual(["STORE_CHOICE", "STORE_CHANGE_CANCEL"]);
  });

  it("바꾸기 switches to the new store with its detail and moves on", async () => {
    getStoreDetail.mockResolvedValue(detail("s2"));
    renderStep(created());
    fireEvent.click(await option(/Hongdae/));
    fireEvent.click(primary());

    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "바꾸기" }));

    expect(step()).toBe("pc");
    expect(eventTypes()).toEqual(["STORE_CHOICE", "STORE_CHANGE_CONFIRM", "STORE_DETAIL", "NEXT"]);
    expect(events[2]).toEqual({ type: "STORE_DETAIL", detail: detail("s2") });
  });

  it("continuing with the same store does not ask", async () => {
    renderStep(created());
    await option(/Dosan/);

    fireEvent.click(primary());

    await waitFor(() => expect(step()).toBe("pc"));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(getStoreDetail).not.toHaveBeenCalled();
  });
});
