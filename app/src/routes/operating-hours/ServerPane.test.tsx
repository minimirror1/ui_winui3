import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import i18n from "@/i18n";
import { opsLoadFromServer, opsPushToServer } from "@/ipc/operatingHours";
import { useOperatingHoursStore, type OpsServerDay } from "@/stores/operatingHoursStore";
import { OPS_DAY_META, type OpsDayKey } from "./dayMeta";
import { OPS_BULK_OPEN_KEY, ServerPane } from "./ServerPane";
import koJson from "@/i18n/ko.json";
import { describedByIds } from "@/test/fixtures";

vi.mock("@/ipc/operatingHours", () => ({
  opsLoadFromServer: vi.fn(),
  opsPushToServer: vi.fn(),
  deviceGetOperatingHours: vi.fn(),
  opsSendToDevice: vi.fn(),
  opsSendToDeviceRange: vi.fn(),
  opsCompareDevice: vi.fn(),
  opsCompareDeviceRange: vi.fn(),
}));

vi.mock("@/ipc/settings", () => ({ getAppSettings: vi.fn() }));
vi.mock("@/ipc/backend", () => ({ backendGetSettings: vi.fn() }));

// The "여러 요일 한 번에" panel remembers being folded; every test starts from the default (open).
beforeEach(() => localStorage.removeItem(OPS_BULK_OPEN_KEY));

/**
 * `architecture.md` §10-9 — the cache fallback is only half a feature if the operator cannot tell
 * a cached schedule from a live one (`OperatingHoursSyncViewModel.cs:318-320`). The Rust half of
 * the fallback (`ops_cache::load` behind `load_cache_or_failure`) is pinned by
 * `acc-core/tests/operating_hours_cache.rs`; the store flag by `operatingHoursStore.test.ts`.
 * This is the last link: the flag has to reach the screen.
 */
/** A row's line for fields holding text that is not a time (its own text: the columns, then the message). */
const anyBadFieldMessage = (content: string) => content.endsWith(koJson.TimeInput_Invalid);

describe("ServerPane — cache fallback is visible (architecture.md §10-9)", () => {
  beforeEach(() => {
    useOperatingHoursStore.getState().reset();
  });

  it("says the schedule came from the cache when the server read fell back", () => {
    useOperatingHoursStore.setState({
      loadStatus: "loaded",
      isFromCache: true,
      serverStatusMessage: "Loaded operating hours from local cache.",
    });

    render(<ServerPane />);

    // The line stays Korean; the backend's English words are only in its hover text.
    expect(screen.getByText("캐시에서 로드됨")).toHaveAttribute(
      "title",
      "캐시에서 로드됨 · Loaded operating hours from local cache.",
    );
    expect(screen.queryByText(/Loaded operating hours/)).not.toBeInTheDocument();
    expect(screen.queryByText(/서버에서 로드됨/)).not.toBeInTheDocument();
  });

  it("says the schedule came from the server when it did", () => {
    useOperatingHoursStore.setState({
      loadStatus: "loaded",
      isFromCache: false,
      serverStatusMessage: "Loaded operating hours from server.",
    });

    render(<ServerPane />);

    expect(screen.getByText("서버에서 로드됨")).toBeInTheDocument();
    expect(screen.queryByText(/Loaded operating hours/)).not.toBeInTheDocument();
    expect(screen.queryByText(/캐시에서 로드됨/)).not.toBeInTheDocument();
  });

  it("claims neither source while nothing is loaded", () => {
    render(<ServerPane />);

    expect(screen.queryByText(/캐시에서 로드됨/)).not.toBeInTheDocument();
    expect(screen.queryByText(/서버에서 로드됨/)).not.toBeInTheDocument();
  });

  it("shows the failure message when there was no cache to fall back to", () => {
    useOperatingHoursStore.setState({
      loadStatus: "error",
      isFromCache: false,
      serverStatusMessage: "Backend store id is not selected.",
      serverStatusCode: "store_not_selected",
    });

    render(<ServerPane />);

    expect(
      screen.getByText("매장 ID가 선택되지 않았습니다. 매장·서버 설정에서 매장을 선택하고 저장하십시오."),
    ).toBeInTheDocument();
    expect(screen.queryByText("Backend store id is not selected.")).not.toBeInTheDocument();
    expect(screen.queryByText(/캐시에서 로드됨/)).not.toBeInTheDocument();
  });

  it("says the load failed in Korean for an unknown/null code, with the raw message only in the hover text", () => {
    useOperatingHoursStore.setState({
      loadStatus: "error",
      isFromCache: false,
      serverStatusMessage: "Backend response body is empty.",
      serverStatusCode: null,
    });

    render(<ServerPane />);

    expect(screen.getByText("서버에서 로드 실패")).toHaveAttribute(
      "title",
      "서버에서 로드 실패 · Backend response body is empty.",
    );
    expect(screen.queryByText(/Backend response body is empty/)).not.toBeInTheDocument();
  });
});

describe("ServerPane — the schedule's modified time (S4)", () => {
  const SCHEDULE = {
    storeId: "S1",
    storeName: "하남",
    timezone: "Asia/Seoul",
    modifiedAt: "2026-02-25T01:49:43.727Z",
    days: [],
    checksum: 0,
  };

  beforeEach(() => {
    useOperatingHoursStore.getState().reset();
  });

  afterEach(async () => {
    await act(async () => {
      await i18n.changeLanguage("ko");
    });
  });

  it("shows a date and time in the store's zone, keeping the raw ISO text in the time element", () => {
    useOperatingHoursStore.setState({ loadStatus: "loaded", schedule: SCHEDULE });

    const { container } = render(<ServerPane />);

    const time = container.querySelector("time");
    // 24-hour like every other date in the app (q10-c8-3): 10:49, not 「오전 10:49」.
    expect(time).toHaveTextContent("수정 2026. 2. 25. 10:49");
    expect(time?.textContent).not.toMatch(/오전|오후/);
    expect(time).toHaveAttribute("dateTime", SCHEDULE.modifiedAt);
    expect(time).toHaveAttribute("title", SCHEDULE.modifiedAt);
    // Name, ID, zone and the time share the one meta line under the title.
    const meta = screen.getByText("하남").parentElement!;
    expect(meta).toContainElement(screen.getByText("Asia/Seoul"));
    expect(meta).toContainElement(time);
    expect(screen.queryByText(/2026-02-25T01:49/)).not.toBeInTheDocument();
  });

  it("follows the UI language", async () => {
    await act(async () => {
      await i18n.changeLanguage("en");
    });
    useOperatingHoursStore.setState({ loadStatus: "loaded", schedule: SCHEDULE });

    const { container } = render(<ServerPane />);

    expect(container.querySelector("time")?.textContent?.replace(/\s/g, " ")).toBe("Modified 2/25/2026, 10:49");
  });

  it("leaves the time out when the schedule has none", () => {
    useOperatingHoursStore.setState({ loadStatus: "loaded", schedule: { ...SCHEDULE, modifiedAt: null } });

    const { container } = render(<ServerPane />);

    expect(container.querySelector("time")).toBeNull();
    expect(screen.getByText("하남").parentElement).toContainElement(screen.getByText("Asia/Seoul"));
  });
});

/**
 * Panel edge — the Phase 42 green top accent (`OpsServerPanelBorderBrush`) is gone since t19-c9a; the shell
 * card's neutral border frames the pane, and never a light-only hex literal.
 */
describe("ServerPane — panel edge", () => {
  beforeEach(() => {
    useOperatingHoursStore.getState().reset();
  });

  it("draws no coloured accent edge (t19-c9a: the shell's neutral border; the SERVER chip names the side)", () => {
    const { container } = render(<ServerPane />);

    const section = container.querySelector("section");
    expect(section?.className).not.toContain("panel-border");
    expect(section?.className).not.toContain("#22c55e");
  });
});

/**
 * `OpsServerAccentBrush` parity (Phase 43) — the SERVER caption chip and the load-from-server
 * button foreground must come from the theme-aware accent token.
 */
describe("ServerPane — accent token (OpsServerAccentBrush parity)", () => {
  beforeEach(() => {
    useOperatingHoursStore.getState().reset();
  });

  // The chip background is always dark (--ops-server-chip-bg), so its caption uses
  // --ops-server-chip-fg: the light accent read 3.7:1 there (test/theme-contrast.test.ts).
  it("colors the SERVER caption chip with --ops-server-chip-fg", () => {
    render(<ServerPane />);

    expect(screen.getByText("서버 · 화면").className).toContain("text-[var(--ops-server-chip-fg)]");
  });
});

/**
 * Button hierarchy (sched-audit S6) — one primary button per card: "서버로 전송" is the default
 * (filled primary) button and "서버에서 불러오기" a plain outline, no longer the dark WinUI fill
 * (`--ops-server-load-bg`, a dark block in the light theme too) beside a second filled button.
 */
describe("ServerPane — button hierarchy (sched-audit S6)", () => {
  beforeEach(() => {
    useOperatingHoursStore.getState().reset();
  });

  it("makes push-to-server the primary button", () => {
    render(<ServerPane />);

    expect(screen.getByRole("button", { name: /서버로 전송$/ }).className).toContain("bg-primary");
  });

  it("leaves load-from-server a plain outline", () => {
    render(<ServerPane />);

    const className = screen.getByRole("button", { name: /서버에서 불러오기$/ }).className;
    expect(className).toContain("border-border");
    expect(className).not.toContain("bg-primary");
    expect(className).not.toContain("ops-server-load-bg");
    expect(className).not.toContain("text-white");
  });
});

/**
 * Static XAML Border Background literal parity (Phase 52) — the SERVER caption chip background
 * must come from --ops-server-chip-bg instead of a hardcoded Tailwind hex.
 */
describe("ServerPane — chip background token (OperatingHoursSyncPage.xaml:139 Border Background parity)", () => {
  beforeEach(() => {
    useOperatingHoursStore.getState().reset();
  });

  it("colors the SERVER caption chip background with --ops-server-chip-bg", () => {
    render(<ServerPane />);

    const className = screen.getByText("서버 · 화면").className;
    expect(className).toContain("bg-[var(--ops-server-chip-bg)]");
    expect(className).not.toContain("bg-[#223a2b]");
  });
});

/**
 * `OperatingHoursSyncPage.xaml:170`/`:178` `FontIcon` parity (Phase 61) — the Load/Push buttons
 * must lead with an icon, matching the WinUI `FontIcon`+`TextBlock` `StackPanel`, not text-only
 * labels. Segoe Fluent E896/E898 are now the lucide `Download`/`Upload` icons (ACC UX renewal P0).
 */
describe("ServerPane — action icons (OperatingHoursSyncPage.xaml:170/:178 FontIcon parity)", () => {
  beforeEach(() => {
    useOperatingHoursStore.getState().reset();
  });

  it("shows the Download icon on the load-from-server button", () => {
    render(<ServerPane />);

    expect(
      screen.getByRole("button", { name: /서버에서 불러오기$/ }).querySelector("svg.lucide-download"),
    ).toBeInTheDocument();
  });

  it("shows the Upload icon on the push-to-server button", () => {
    render(<ServerPane />);

    expect(
      screen.getByRole("button", { name: /서버로 전송$/ }).querySelector("svg.lucide-upload"),
    ).toBeInTheDocument();
  });
});

/**
 * 00:00–00:00 is how the wire says "closed" (there is no closed flag) and an equal non-zero pair has
 * no meaning of its own, so a row that is not closed but opens and closes at the same minute is
 * invalid: it says so under itself, "서버로 전송" stays off, and the row is never turned into a closed
 * day for the operator — the "휴무" switch is the only way to close it. The device sends follow the
 * same rows (`DevicePane.test.tsx`, `operatingHoursStore.test.ts`).
 */
describe("ServerPane — a row that opens and closes at the same minute", () => {
  const ROW_MESSAGE = "여는 시간과 닫는 시간이 같습니다. 휴무로 지정하려면 '휴무' 스위치를 사용하십시오.";
  const PUSH = /서버로 전송$/;
  /** The message under the table names its day first. */
  const rowMessage = (day: string) => `${day}: ${ROW_MESSAGE}`;
  const INVALID_HOURS = koJson.OperatingHours_Error_InvalidHours;
  /** Any day's message: matched on an element's own text, so no container matches it too. */
  const anyRowMessage = (content: string) => content.endsWith(ROW_MESSAGE);

  /** Mon–Sun 09:00–22:00, with the given days replaced. */
  function week(replace: Partial<Record<OpsDayKey, Omit<OpsServerDay, "dayKey">>> = {}): OpsServerDay[] {
    return OPS_DAY_META.map(({ key }) => ({
      dayKey: key,
      openMinutes: 540,
      closeMinutes: 1320,
      isClosed: false,
      ...replace[key],
    }));
  }

  /** A day's row in the table: its label's parent holds the two time fields and the switch. */
  function dayRow(day: string): HTMLElement {
    const label = screen.getAllByText(day).find((element) => element.closest("button") === null)!;
    return label.parentElement!;
  }

  function timeFields(day: string): HTMLInputElement[] {
    return Array.from(dayRow(day).querySelectorAll<HTMLInputElement>('input[placeholder="HH:MM"]'));
  }

  beforeEach(() => {
    useOperatingHoursStore.getState().reset();
    vi.mocked(opsPushToServer).mockReset();
    vi.mocked(opsPushToServer).mockResolvedValue({
      success: false,
      fromCache: false,
      message: "Backend is unreachable.",
      code: null,
      schedule: null,
    });
  });

  afterEach(async () => {
    await act(async () => {
      await i18n.changeLanguage("ko");
    });
  });

  it("names that row alone under the table, ties its two fields and the push button to the message, and keeps the row open", () => {
    useOperatingHoursStore.setState({ serverDays: week({ MON: { openMinutes: 0, closeMinutes: 0, isClosed: false } }) });

    render(<ServerPane />);

    const message = screen.getByText(rowMessage("월"));
    expect(message).toHaveAttribute("role", "alert");
    // Not inside the row: the row stays as tall as the device row beside it.
    expect(dayRow("월")).not.toContainElement(message);
    expect(dayRow("일").compareDocumentPosition(message) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(message.id).not.toBe("");
    for (const field of timeFields("월")) {
      expect(field).toHaveAttribute("aria-invalid", "true");
      expect(describedByIds(field)).toEqual([message.id]);
    }
    expect(screen.getByRole("button", { name: PUSH })).toBeDisabled();
    expect(screen.getByRole("button", { name: PUSH })).toHaveAttribute("aria-describedby", message.id);

    // Only Monday is flagged, and it is still an open day: nothing closed it for the operator.
    expect(screen.getAllByText(anyRowMessage)).toHaveLength(1);
    for (const field of timeFields("화")) {
      expect(field).not.toHaveAttribute("aria-invalid");
      expect(describedByIds(field)).toEqual([]);
    }
    expect(within(dayRow("월")).getByRole("switch")).toHaveAttribute("aria-checked", "false");
    expect(timeFields("월").map((field) => field.value)).toEqual(["00:00", "00:00"]);
  });

  it("flags an equal pair that is not midnight the same way, once per row", () => {
    useOperatingHoursStore.setState({
      serverDays: week({ TUE: { openMinutes: 540, closeMinutes: 540, isClosed: false }, THU: { openMinutes: 1439, closeMinutes: 1439, isClosed: false } }),
    });

    render(<ServerPane />);

    expect(screen.getAllByText(anyRowMessage)).toHaveLength(2);
    const tuesdayMessage = screen.getByText(rowMessage("화"));
    const thursdayMessage = screen.getByText(rowMessage("목"));
    // In day order, Tuesday first.
    expect(tuesdayMessage.compareDocumentPosition(thursdayMessage) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(tuesdayMessage.id).not.toBe(thursdayMessage.id);
    expect(screen.getByRole("button", { name: PUSH })).toBeDisabled();
    // One reason is enough for the button; it is the first flagged row's.
    expect(screen.getByRole("button", { name: PUSH })).toHaveAttribute("aria-describedby", tuesdayMessage.id);
  });

  it("raises the message when a row's own fields are edited into the same time, and takes it away again", () => {
    useOperatingHoursStore.setState({ serverDays: week() });
    render(<ServerPane />);
    expect(screen.queryByText(anyRowMessage)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: PUSH })).toBeEnabled();

    fireEvent.change(timeFields("수")[1], { target: { value: "09:00" } });

    expect(screen.getByText(rowMessage("수"))).toBeInTheDocument();
    expect(screen.getByRole("button", { name: PUSH })).toBeDisabled();

    fireEvent.change(timeFields("수")[1], { target: { value: "09:01" } });

    expect(screen.queryByText(anyRowMessage)).not.toBeInTheDocument();
    expect(timeFields("수")[1]).not.toHaveAttribute("aria-invalid");
    expect(screen.getByRole("button", { name: PUSH })).toBeEnabled();
  });

  it("keeps cleared fields empty — never 00:00–00:00, what used to go out as a closed day — and flags them on leaving", () => {
    useOperatingHoursStore.setState({ serverDays: week() });
    render(<ServerPane />);

    for (const field of timeFields("금")) {
      fireEvent.change(field, { target: { value: "" } });
      fireEvent.blur(field);
    }

    expect(timeFields("금").map((field) => field.value)).toEqual(["", ""]);
    expect(screen.queryByText(anyRowMessage)).not.toBeInTheDocument();
    // Empty is not a time: one line under the row names both fields, not the time-order note.
    expect(screen.queryByText(`금: ${INVALID_HOURS}`)).not.toBeInTheDocument();
    const messages = screen.getAllByText(anyBadFieldMessage);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toHaveTextContent(`금 오픈·마감: ${koJson.TimeInput_Invalid}`);
    timeFields("금").forEach((field) => {
      expect(field).toHaveAttribute("aria-invalid", "true");
      expect(describedByIds(field)).toEqual([messages[0].id]);
    });
    expect(within(dayRow("금")).getByRole("switch")).toHaveAttribute("aria-checked", "false");
    expect(screen.getByRole("button", { name: PUSH })).toBeDisabled();
    expect(screen.getByRole("button", { name: PUSH })).toHaveAttribute("aria-describedby", messages[0].id);
    // The row itself still holds its last good hours; nothing on screen claims otherwise.
    const friday = useOperatingHoursStore.getState().serverDays.find((day) => day.dayKey === "FRI")!;
    expect([friday.openMinutes, friday.closeMinutes]).toEqual([540, 1320]);
  });

  it("is cleared by the 휴무 switch, the one way to close a day — the row keeps the times it had", () => {
    useOperatingHoursStore.setState({ serverDays: week({ MON: { openMinutes: 0, closeMinutes: 0, isClosed: false } }) });
    render(<ServerPane />);
    expect(screen.getByRole("button", { name: PUSH })).toBeDisabled();

    fireEvent.click(within(dayRow("월")).getByRole("switch"));

    expect(screen.queryByText(anyRowMessage)).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    for (const field of timeFields("월")) {
      expect(field).toBeDisabled();
      expect(field).not.toHaveAttribute("aria-invalid");
    }
    expect(screen.getByRole("button", { name: PUSH })).toBeEnabled();
    expect(useOperatingHoursStore.getState().serverDays[0]).toEqual({
      dayKey: "MON",
      openMinutes: 0,
      closeMinutes: 0,
      isClosed: true,
    });
  });

  it("is no error for a closed day, with 00:00 on both fields or any equal pair behind its switch", () => {
    useOperatingHoursStore.setState({
      serverDays: week({
        SAT: { openMinutes: 0, closeMinutes: 0, isClosed: true },
        SUN: { openMinutes: 600, closeMinutes: 600, isClosed: true },
      }),
    });

    render(<ServerPane />);

    expect(screen.queryByText(anyRowMessage)).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: PUSH })).toBeEnabled();
    expect(screen.getByRole("button", { name: PUSH })).not.toHaveAttribute("aria-describedby");
  });

  it("does not give a row that opens after it closes this message — the invalid-hours note covers it, and the push stays off", () => {
    useOperatingHoursStore.setState({ serverDays: week({ MON: { openMinutes: 1320, closeMinutes: 120, isClosed: false } }) });

    render(<ServerPane />);

    expect(screen.queryByText(anyRowMessage)).not.toBeInTheDocument();
    expect(screen.getByText(/^월: 여는 시간이 닫는 시간보다 빨라야/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: PUSH })).toBeDisabled();
  });

  it("keeps the push button off for such a row — a click saves nothing — and lets it save once the row is fixed", async () => {
    useOperatingHoursStore.setState({ serverDays: week({ MON: { openMinutes: 540, closeMinutes: 540, isClosed: false } }) });
    render(<ServerPane />);

    fireEvent.click(screen.getByRole("button", { name: PUSH }));
    expect(opsPushToServer).not.toHaveBeenCalled();

    fireEvent.change(timeFields("월")[1], { target: { value: "18:00" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: PUSH }));
    });

    expect(opsPushToServer).toHaveBeenCalledTimes(1);
    expect(opsPushToServer).toHaveBeenCalledWith([
      { dayOfWeek: "MON", openMinutes: 540, closeMinutes: 1080 },
      ...["TUE", "WED", "THU", "FRI", "SAT", "SUN"].map((dayOfWeek) => ({ dayOfWeek, openMinutes: 540, closeMinutes: 1320 })),
    ]);
  });

  it("says it in English too, naming the switch as the row labels it", async () => {
    await act(async () => {
      await i18n.changeLanguage("en");
    });
    useOperatingHoursStore.setState({ serverDays: week({ MON: { openMinutes: 0, closeMinutes: 0, isClosed: false } }) });

    render(<ServerPane />);

    expect(
      screen.getByText("Mon: Open and close times are the same. Use the “Closed” switch to mark a closed day."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Push to server" })).toBeDisabled();
  });
});

/**
 * sched-audit S13 — a closed day used to show its stored times greyed out, which reads differently from
 * the device pane's "휴무". It now shows "휴무" where its times would be; the fields stay in the row
 * (hidden, disabled, same values) so opening the day again brings the times back unchanged.
 */
describe("ServerPane — a closed day shows 휴무 in place of its times (sched-audit S13)", () => {
  function dayRow(day: string): HTMLElement {
    return screen.getAllByText(day).find((element) => element.closest("button") === null)!.parentElement!;
  }

  function timeFields(day: string): HTMLInputElement[] {
    return Array.from(dayRow(day).querySelectorAll<HTMLInputElement>('input[placeholder="HH:MM"]'));
  }

  beforeEach(() => {
    useOperatingHoursStore.getState().reset();
    useOperatingHoursStore.setState({
      serverDays: OPS_DAY_META.map(({ key }) => ({
        dayKey: key,
        openMinutes: 540,
        closeMinutes: 1320,
        isClosed: key === "SUN",
      })),
    });
  });

  it("puts 휴무 over the closed day's hidden fields, which keep their stored times", () => {
    render(<ServerPane />);

    expect(within(dayRow("일")).getByText("휴무")).toBeInTheDocument();
    for (const field of timeFields("일")) {
      expect(field).toHaveClass("invisible");
      expect(field).toBeDisabled();
    }
    expect(timeFields("일").map((field) => field.value)).toEqual(["09:00", "22:00"]);
  });

  it("leaves an open day's fields visible with no placeholder", () => {
    render(<ServerPane />);

    expect(within(dayRow("월")).queryByText("휴무")).not.toBeInTheDocument();
    for (const field of timeFields("월")) {
      expect(field).not.toHaveClass("invisible");
    }
  });

  it("brings the fields back with the same times when the day is opened again", () => {
    render(<ServerPane />);

    fireEvent.click(within(dayRow("일")).getByRole("switch"));

    expect(within(dayRow("일")).queryByText("휴무")).not.toBeInTheDocument();
    for (const field of timeFields("일")) {
      expect(field).not.toHaveClass("invisible");
      expect(field).toBeEnabled();
    }
    expect(timeFields("일").map((field) => field.value)).toEqual(["09:00", "22:00"]);
  });
});

describe("ServerPane — accessible names and the store ID (sched-audit S14)", () => {
  beforeEach(() => {
    useOperatingHoursStore.getState().reset();
  });

  afterEach(async () => {
    await act(async () => {
      await i18n.changeLanguage("ko");
    });
  });

  it("names each time input by its day and whether it opens or closes", () => {
    const { container } = render(<ServerPane />);

    const timeInputs = container.querySelectorAll('input[placeholder="HH:MM"]');
    // The apply-to-days form's own (already labelled) pair above the table, then 7 days × open/close in the table.
    expect(timeInputs).toHaveLength(16);
    timeInputs.forEach((input) => expect(input).toHaveAccessibleName(/\S/));
    expect(timeInputs[2]).toHaveAccessibleName("월 오픈");
    expect(timeInputs[3]).toHaveAccessibleName("월 마감");
    expect(timeInputs[15]).toHaveAccessibleName("일 마감");
    expect(screen.getAllByRole("switch", { name: "휴무" })).toHaveLength(7);
  });

  it("names them in English too", async () => {
    await act(async () => {
      await i18n.changeLanguage("en");
    });

    const { container } = render(<ServerPane />);

    const timeInputs = container.querySelectorAll('input[placeholder="HH:MM"]');
    expect(timeInputs[2]).toHaveAccessibleName("Mon Open");
    expect(timeInputs[3]).toHaveAccessibleName("Mon Close");
  });

  it("shows the store ID as text, not as a read-only input in the Tab order", () => {
    useOperatingHoursStore.setState({ storeId: "0PK85FSNX2TFA" });

    const { container } = render(<ServerPane />);

    expect(screen.getByText("0PK85FSNX2TFA").tagName).toBe("SPAN");
    expect(screen.queryByDisplayValue("0PK85FSNX2TFA")).not.toBeInTheDocument();
    expect(container.querySelector("input[readonly]")).toBeNull();
  });
});

/**
 * Spec R3 (N2/N3/N6/N14) — edits stay safe until pushed: the toolbar counts the edited days and each
 * edited row is marked; "되돌리기" (and Ctrl+Z inside this column), "모두 되돌리기" and the row menu's
 * "이 요일 되돌리기" step back; "서버에서 불러오기" over edits asks first; a push says when it saved.
 * With no schedule loaded the baseline is the initial 09:00–22:00 rows, so a reset store is clean.
 */
describe("ServerPane — edit safeguards (spec R3)", () => {
  const UNDO = /되돌리기$/;
  const DISCARD = /모두 되돌리기$/;
  const LOAD = /서버에서 불러오기$/;
  const PUSH = /서버로 전송$/;

  function openField(day: string): HTMLInputElement {
    return screen.getByLabelText(`${day} 오픈`);
  }

  function row(day: string): HTMLElement {
    return openField(day).parentElement!.parentElement!.parentElement!;
  }

  function undoButton() {
    return screen.getAllByRole("button", { name: UNDO }).find((button) => !/모두/.test(button.textContent ?? ""))!;
  }

  function revertFromMenu(day: string) {
    fireEvent.click(screen.getByRole("button", { name: `${day} 메뉴` }));
    fireEvent.click(screen.getByRole("menuitem", { name: "이 요일 되돌리기" }));
  }

  beforeEach(() => {
    useOperatingHoursStore.getState().reset();
    vi.mocked(opsLoadFromServer).mockReset();
    vi.mocked(opsPushToServer).mockReset();
  });

  it("says there are no edits, with both ways back off, on a clean page", () => {
    render(<ServerPane />);

    expect(screen.getByText("수정 없음")).toBeInTheDocument();
    expect(undoButton()).toBeDisabled();
    expect(screen.getByRole("button", { name: DISCARD })).toBeDisabled();
    expect(screen.queryByText("수정됨")).not.toBeInTheDocument();
  });

  it("counts the edited days and marks each edited row, read out as 수정됨", () => {
    render(<ServerPane />);

    fireEvent.change(openField("월"), { target: { value: "10:30" } });
    fireEvent.click(within(row("수")).getByRole("switch"));

    expect(screen.getByText("2개 요일 수정됨")).toBeInTheDocument();
    expect(screen.getAllByText("수정됨")).toHaveLength(2);
    // The mark sits beside the day label, which keeps matching "월" on its own.
    expect(within(row("월")).getByText("월")).toBeInTheDocument();
    expect(within(row("월")).getByText("수정됨")).toBeInTheDocument();
    expect(within(row("화")).queryByText("수정됨")).not.toBeInTheDocument();
  });

  it("되돌리기 steps back one edit, and keystrokes in one time field are one step", () => {
    render(<ServerPane />);

    fireEvent.change(openField("월"), { target: { value: "10:00" } });
    fireEvent.change(openField("월"), { target: { value: "10:30" } });
    fireEvent.change(openField("화"), { target: { value: "11:00" } });

    fireEvent.click(undoButton());
    expect(openField("화")).toHaveValue("09:00");
    expect(openField("월")).toHaveValue("10:30");

    fireEvent.click(undoButton());
    expect(openField("월")).toHaveValue("09:00");
    expect(screen.getByText("수정 없음")).toBeInTheDocument();
    expect(undoButton()).toBeDisabled();
  });

  it("Ctrl+Z inside the column undoes; the browser's own undo is held back", () => {
    render(<ServerPane />);
    fireEvent.change(openField("월"), { target: { value: "10:30" } });

    const notPrevented = fireEvent.keyDown(openField("월"), { key: "z", ctrlKey: true });

    expect(notPrevented).toBe(false);
    expect(openField("월")).toHaveValue("09:00");
  });

  it("모두 되돌리기 puts every row back to the saved schedule, and can itself be undone", () => {
    render(<ServerPane />);
    fireEvent.change(openField("월"), { target: { value: "10:30" } });
    fireEvent.change(openField("금"), { target: { value: "12:00" } });

    fireEvent.click(screen.getByRole("button", { name: DISCARD }));

    expect(openField("월")).toHaveValue("09:00");
    expect(openField("금")).toHaveValue("09:00");
    expect(screen.getByText("수정 없음")).toBeInTheDocument();

    fireEvent.click(undoButton());
    expect(openField("월")).toHaveValue("10:30");
    expect(openField("금")).toHaveValue("12:00");
  });

  it("the row menu reverts that day only, and is off for a day with no edit", () => {
    render(<ServerPane />);
    fireEvent.change(openField("월"), { target: { value: "10:30" } });
    fireEvent.change(openField("화"), { target: { value: "11:00" } });

    revertFromMenu("월");

    expect(openField("월")).toHaveValue("09:00");
    expect(openField("화")).toHaveValue("11:00");
    expect(screen.getByText("1개 요일 수정됨")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "수 메뉴" }));
    expect(screen.getByRole("menuitem", { name: "이 요일 되돌리기" })).toBeDisabled();
  });

  it("holds every way back still while a load or a save is in flight", () => {
    render(<ServerPane />);
    fireEvent.change(openField("월"), { target: { value: "10:30" } });

    act(() => useOperatingHoursStore.setState({ pushing: true }));

    expect(undoButton()).toBeDisabled();
    expect(screen.getByRole("button", { name: DISCARD })).toBeDisabled();
    fireEvent.keyDown(openField("월"), { key: "z", ctrlKey: true });
    expect(useOperatingHoursStore.getState().serverDays[0].openMinutes).toBe(630);
    fireEvent.click(screen.getByRole("button", { name: "월 메뉴" }));
    expect(screen.getByRole("menuitem", { name: "이 요일 되돌리기" })).toBeDisabled();
  });

  it("loads at once with nothing edited", async () => {
    vi.mocked(opsLoadFromServer).mockResolvedValue({ success: false, fromCache: false, message: "x", code: null, schedule: null });
    render(<ServerPane />);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: LOAD }));
    });

    expect(opsLoadFromServer).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("asks before a load replaces edits: 취소 loads nothing and gives focus back to the button", () => {
    render(<ServerPane />);
    fireEvent.change(openField("월"), { target: { value: "10:30" } });
    const load = screen.getByRole("button", { name: LOAD });
    load.focus();

    fireEvent.click(load);

    const dialog = screen.getByRole("dialog", { name: "서버 값으로 바꾸시겠습니까?" });
    expect(dialog).toHaveTextContent("수정한 1개 요일이 서버에 저장된 값으로 바뀝니다.");
    expect(within(dialog).getByRole("button", { name: "취소" })).toHaveFocus();

    fireEvent.click(within(dialog).getByRole("button", { name: "취소" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(opsLoadFromServer).not.toHaveBeenCalled();
    expect(openField("월")).toHaveValue("10:30");
    expect(load).toHaveFocus();
  });

  it("loads once on the question's 불러오기", async () => {
    vi.mocked(opsLoadFromServer).mockResolvedValue({ success: false, fromCache: false, message: "x", code: null, schedule: null });
    render(<ServerPane />);
    fireEvent.change(openField("월"), { target: { value: "10:30" } });
    fireEvent.click(screen.getByRole("button", { name: LOAD }));

    await act(async () => {
      fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "불러오기" }));
    });

    expect(opsLoadFromServer).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("says when the server saved the rows after a push, until the next load", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 10, 25, 14, 7, 30));
    const schedule = {
      storeId: "store-1",
      storeName: "Store One",
      timezone: "Asia/Seoul",
      modifiedAt: null,
      checksum: 1,
      days: OPS_DAY_META.map((meta) => ({ dayOfWeek: meta.key, openMinutes: 630, closeMinutes: 1320 })),
    };
    vi.mocked(opsPushToServer).mockResolvedValue({ success: true, fromCache: false, message: "Saved.", code: null, schedule });
    vi.mocked(opsLoadFromServer).mockReturnValue(new Promise(() => undefined));
    try {
      useOperatingHoursStore.setState({ loadStatus: "loaded", isFromCache: false });
      render(<ServerPane />);
      fireEvent.change(openField("월"), { target: { value: "10:30" } });

      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: PUSH }));
      });

      expect(screen.getByText("서버에 저장됨 · 14:07")).toBeInTheDocument();
      expect(screen.queryByText("서버에서 로드됨")).not.toBeInTheDocument();
      expect(screen.getByText("수정 없음")).toBeInTheDocument();
      expect(undoButton()).toBeDisabled();

      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: LOAD }));
      });
      expect(screen.queryByText(/서버에 저장됨/)).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("ServerPane — weekly timeline and the invalid-hours note", () => {
  const PUSH = /서버로 전송$/;
  const RULE = "여는 시간이 닫는 시간보다 빨라야 하고, 두 시간 모두 00:00~23:59 사이여야 합니다. 자정을 넘기는 영업시간은 보낼 수 없습니다.";

  function row(day: string): HTMLElement {
    return screen.getByLabelText(`${day} 오픈`).parentElement!.parentElement!.parentElement!;
  }

  beforeEach(() => {
    useOperatingHoursStore.getState().reset();
    vi.mocked(opsPushToServer).mockReset();
    vi.mocked(opsPushToServer).mockResolvedValue({
      success: false,
      fromCache: false,
      message: "Backend is unreachable.",
      code: null,
      schedule: null,
    });
  });

  afterEach(async () => {
    await act(async () => {
      await i18n.changeLanguage("ko");
    });
  });

  it("blocks the push for a day that closes before it opens, naming the day and the rule", async () => {
    render(<ServerPane />);
    expect(screen.queryByText(`토: ${RULE}`)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: PUSH })).toBeEnabled();

    fireEvent.change(screen.getByLabelText("토 마감"), { target: { value: "02:00" } });

    const note = screen.getByText(`토: ${RULE}`);
    expect(note).toHaveAttribute("role", "alert");
    expect(row("일").compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    for (const field of ["토 오픈", "토 마감"]) {
      expect(screen.getByLabelText(field)).toHaveAttribute("aria-invalid", "true");
      expect(describedByIds(screen.getByLabelText(field))).toEqual([note.id]);
    }
    expect(screen.getByLabelText("금 마감")).not.toHaveAttribute("aria-invalid");
    const push = screen.getByRole("button", { name: PUSH });
    expect(push).toBeDisabled();
    expect(push).toHaveAttribute("aria-describedby", note.id);
    await act(async () => {
      fireEvent.click(push);
    });
    expect(opsPushToServer).not.toHaveBeenCalled();
  });

  it("lists every invalid day in one note — a 24:00-equivalent close included", () => {
    render(<ServerPane />);
    fireEvent.change(screen.getByLabelText("월 마감"), { target: { value: "01:00" } });
    act(() => {
      useOperatingHoursStore.getState().setServerDay("THU", { openMinutes: 540, closeMinutes: 1440 });
    });

    expect(screen.getByText(`월, 목: ${RULE}`)).toHaveAttribute("role", "alert");
    expect(screen.getByLabelText("목 마감")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("button", { name: PUSH })).toBeDisabled();
  });

  it("drops the note and sends again once the day is closed or its hours are fixed", async () => {
    render(<ServerPane />);
    fireEvent.change(screen.getByLabelText("토 마감"), { target: { value: "02:00" } });
    fireEvent.click(within(row("토")).getByRole("switch", { name: "휴무" }));
    expect(screen.queryByText(`토: ${RULE}`)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: PUSH })).toBeEnabled();

    fireEvent.click(within(row("토")).getByRole("switch", { name: "휴무" }));
    expect(screen.getByText(`토: ${RULE}`)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("토 마감"), { target: { value: "23:00" } });
    expect(screen.queryByText(`토: ${RULE}`)).not.toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: PUSH }));
    });
    expect(opsPushToServer).toHaveBeenCalledTimes(1);
    expect(vi.mocked(opsPushToServer).mock.calls[0][0]).toContainEqual({ dayOfWeek: "SAT", openMinutes: 540, closeMinutes: 1380 });
  });

  it("says it in English too", async () => {
    await act(async () => {
      await i18n.changeLanguage("en");
    });
    render(<ServerPane />);
    fireEvent.change(screen.getByLabelText("Sat Close"), { target: { value: "02:00" } });
    expect(
      screen.getByText(
        "Sat: Open must be earlier than close, and both within 00:00–23:59. Hours that run past midnight cannot be sent.",
      ),
    ).toHaveAttribute("role", "alert");
    expect(screen.getByRole("button", { name: /Push to server$/ })).toBeDisabled();
  });

  it("gives every row a timeline, shown only in a wide column and hidden from assistive tech", () => {
    render(<ServerPane />);
    for (const { key } of OPS_DAY_META) {
      const label = i18n.t(`OperatingHours_Day_${key}`);
      const timeline = row(label).querySelector('[aria-hidden="true"].relative.h-5')!;
      expect(timeline).not.toBeNull();
      expect(timeline.parentElement).toHaveClass("hidden", "@min-[40rem]:block");
    }
  });

  it("draws the device's hours in the timeline once the device has been read", () => {
    const deviceLine = (day: string) => row(day).querySelectorAll('[class*="--ops-device-accent"]');
    render(<ServerPane />);
    expect(deviceLine("월")).toHaveLength(0);

    act(() => {
      useOperatingHoursStore.setState((state) => ({
        deviceDays: state.deviceDays.map((day) => ({ ...day, openMinutes: 540, closeMinutes: 1320, hasData: true })),
      }));
    });
    expect(deviceLine("월")).toHaveLength(1);
  });
});

/**
 * q10-c7-1 — the row fields are 24-hour `TimeInput24` text, not `<input type="time">` (whose display followed the
 * OS locale: "오전 09:00", "09:00 AM"), and the meta line never starts with a dash or a dangling dot.
 */
describe("ServerPane — 24-hour time fields and the meta line (q10-c7-1)", () => {
  const PUSH = /서버로 전송$/;
  const INVALID_HOURS = koJson.OperatingHours_Error_InvalidHours;

  beforeEach(() => {
    useOperatingHoursStore.getState().reset();
  });

  afterEach(async () => {
    await act(async () => {
      await i18n.changeLanguage("ko");
    });
  });

  /** The meta line under the title: the paragraph that holds the store item. */
  function metaLine(): HTMLElement {
    return screen.getAllByText(/매장 미설정|서버에서 로드|매장 ID가|S-1/)[0].closest("p")!;
  }

  it.each(["ko", "en"])("shows the rows as 24-hour HH:MM text in %s — never AM/PM", async (language) => {
    await act(async () => {
      await i18n.changeLanguage(language);
    });
    useOperatingHoursStore.setState({
      serverDays: OPS_DAY_META.map(({ key }) => ({ dayKey: key, openMinutes: 540, closeMinutes: 1320, isClosed: false })),
    });

    const { container } = render(<ServerPane />);

    const open = screen.getByLabelText(language === "ko" ? "월 오픈" : "Mon Open");
    const close = screen.getByLabelText(language === "ko" ? "월 마감" : "Mon Close");
    expect(open).toHaveAttribute("type", "text");
    expect(open).toHaveValue("09:00");
    expect(close).toHaveValue("22:00");
    expect(container.querySelector('input[type="time"]')).toBeNull();
    for (const input of container.querySelectorAll("input")) {
      expect(input.value).not.toMatch(/AM|PM|오전|오후/);
    }
  });

  it("writes a typed 24-hour time to the row as minutes, and Arrow keys step it", () => {
    render(<ServerPane />);
    const close = screen.getByLabelText("월 마감");

    fireEvent.change(close, { target: { value: "2130" } });
    expect(close).toHaveValue("21:30");
    const monday = () => useOperatingHoursStore.getState().serverDays.find((day) => day.dayKey === "MON")!;
    expect(monday().closeMinutes).toBe(21 * 60 + 30);

    fireEvent.keyDown(close, { key: "PageUp" });
    expect(close).toHaveValue("22:30");
    expect(monday().closeMinutes).toBe(22 * 60 + 30);
  });

  it("keeps text that is not a time visible, says so right under the row, counts it, and holds every write", () => {
    render(<ServerPane />);
    const open = screen.getByLabelText("화 오픈");
    fireEvent.change(screen.getByLabelText("월 마감"), { target: { value: "21:00" } });
    expect(screen.getByText("1개 요일 수정됨")).toBeInTheDocument();

    fireEvent.change(open, { target: { value: "2500" } });
    fireEvent.blur(open);

    expect(open).toHaveValue("25:00");
    expect(open).toHaveAttribute("aria-invalid", "true");
    // The field's message (not the time-order note), linked to the field and to "서버로 전송". It is a line of its own
    // in the flow right after the row — never floated over the next row's inputs.
    const message = screen.getByText("오픈: HH:MM 형식(00:00–23:59)으로 입력해 주십시오");
    expect(message.previousElementSibling).toContainElement(open);
    expect(message).not.toHaveClass("absolute");
    expect(message).toHaveTextContent("화 오픈: HH:MM 형식(00:00–23:59)으로 입력해 주십시오");
    expect(describedByIds(open)).toEqual([message.id]);
    expect(describedByIds(screen.getByLabelText("화 마감"))).toEqual([]);
    expect(screen.queryByText(`화: ${INVALID_HOURS}`)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: PUSH })).toBeDisabled();
    expect(screen.getByRole("button", { name: PUSH })).toHaveAttribute("aria-describedby", message.id);
    // The dirty indicator counts the bad field beside the edits rather than hiding it.
    expect(screen.getByText("1개 요일 수정됨 · 잘못된 값 1개")).toBeInTheDocument();
    // The store's own gate (device sends, the push action) sees it too; the row keeps its last good hours.
    expect(useOperatingHoursStore.getState().serverBadTimeFields).toEqual(["TUE-open"]);
    expect(useOperatingHoursStore.getState().serverDays.find((day) => day.dayKey === "TUE")!.openMinutes).toBe(540);

    fireEvent.change(open, { target: { value: "10:00" } });

    expect(open).not.toHaveAttribute("aria-invalid");
    expect(screen.queryByText(anyBadFieldMessage)).not.toBeInTheDocument();
    expect(screen.getByText("2개 요일 수정됨")).toBeInTheDocument();
    expect(useOperatingHoursStore.getState().serverBadTimeFields).toEqual([]);
  });

  it("counts bad text alone, without claiming 수정 없음, and in English too", async () => {
    render(<ServerPane />);
    const open = screen.getByLabelText("화 오픈");
    expect(screen.getByText("수정 없음")).toBeInTheDocument();

    fireEvent.change(open, { target: { value: "2500" } });
    fireEvent.blur(open);

    expect(screen.getByText("잘못된 값 1개")).toBeInTheDocument();
    expect(screen.queryByText(/수정 없음/)).not.toBeInTheDocument();

    await act(async () => {
      await i18n.changeLanguage("en");
    });
    expect(screen.getByText("1 invalid value(s)")).toBeInTheDocument();
    expect(screen.getByText("Open: Enter the time as HH:MM (00:00–23:59)")).toBeInTheDocument();
  });

  it("does not hold the writes for bad text behind a closed day's switch", () => {
    render(<ServerPane />);
    const open = screen.getByLabelText("수 오픈");
    fireEvent.change(open, { target: { value: "2500" } });
    fireEvent.blur(open);
    expect(screen.getByText(anyBadFieldMessage)).toBeInTheDocument();

    fireEvent.click(screen.getAllByRole("switch", { name: "휴무" })[2]);

    expect(screen.queryByText(anyBadFieldMessage)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: PUSH })).toBeEnabled();
  });

  it("says 매장 미설정 with no store ID — no dash, and no dot before the first item", () => {
    render(<ServerPane />);

    const line = metaLine();
    expect(line).toHaveTextContent(/^매장 미설정$/);
    expect(line.textContent).not.toMatch(/[—–-]/);
    expect(line.firstElementChild).not.toHaveAttribute("aria-hidden");
  });

  it("on a failed load with no store ID shows the store item and the failure as two items, the failure with an icon", () => {
    useOperatingHoursStore.setState({ loadStatus: "error", serverStatusMessage: "boom", serverStatusCode: null });

    render(<ServerPane />);

    const line = metaLine();
    expect(line.textContent).toBe("매장 미설정·서버에서 로드 실패");
    expect(line.textContent).not.toMatch(/[—–]/);
    const failure = screen.getByText("서버에서 로드 실패");
    expect(failure.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
    expect(failure).toHaveStyle({ color: "var(--tone-fault)" });
  });

  it("shows the failure alone when it is the missing store itself — no 매장 미설정 beside it, no separator", () => {
    useOperatingHoursStore.setState({ loadStatus: "error", serverStatusCode: "store_not_selected" });

    render(<ServerPane />);

    const line = metaLine();
    expect(line.textContent).toBe(koJson.OperatingHours_Error_StoreNotSelected);
    expect(line.querySelector('[aria-hidden="true"]:not(svg)')).toBeNull();
  });

  it("keeps the store ID and the failure as separate items, a dot only between them", () => {
    useOperatingHoursStore.setState({ storeId: "S-1", loadStatus: "error", serverStatusCode: null });

    render(<ServerPane />);

    expect(metaLine().textContent).toBe("매장 IDS-1·서버에서 로드 실패");
    expect(screen.queryByText("매장 미설정")).not.toBeInTheDocument();
  });
});
