import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { OperatingHoursLoadResultDto } from "@/ipc/OperatingHoursLoadResultDto";
import type { OperatingHoursScheduleDto } from "@/ipc/OperatingHoursScheduleDto";
import { scheduleFingerprint, writeApplyRecord, type OpsApplyRecord } from "@/lib/operatingHoursStatus";
import { useNavigationRequestStore } from "@/shell/navigationRequest";
import { OperatingHoursSummary } from "./OperatingHoursSummary";

/** Every Tauri command the summary sends goes through here — the raw `invoke`, under every IPC wrapper. */
const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invoke(...args),
}));

const SCHEDULE: OperatingHoursScheduleDto = {
  storeId: "store-1",
  storeName: "Store One",
  timezone: "Asia/Seoul",
  modifiedAt: null,
  checksum: 1,
  days: [
    ...["MON", "TUE", "WED", "THU", "FRI"].map((dayOfWeek) => ({ dayOfWeek, openMinutes: 540, closeMinutes: 1320 })),
    { dayOfWeek: "SAT", openMinutes: 0, closeMinutes: 0 },
    { dayOfWeek: "SUN", openMinutes: 0, closeMinutes: 0 },
  ],
};

const FROM_SERVER: OperatingHoursLoadResultDto = {
  success: true,
  fromCache: false,
  message: "Loaded operating hours from server.",
  code: null,
  schedule: SCHEDULE,
};

function backend({
  storeId = "store-1",
  storeCountryCode = "",
  pingTimeZoneId = "Asia/Seoul",
  load = FROM_SERVER as OperatingHoursLoadResultDto | Error,
} = {}) {
  invoke.mockImplementation((command: string) => {
    switch (command) {
      case "backend_get_settings":
        return Promise.resolve({ storeId, storeCountryCode });
      case "ops_load_from_server":
        return load instanceof Error ? Promise.reject(load) : Promise.resolve(load);
      case "get_app_settings":
        return Promise.resolve({ pingTimeZoneId });
      default:
        return Promise.reject(new Error(`unexpected command ${command}`));
    }
  });
}

/** Monday 2026-11-30, 12:00 in Seoul — a fixed instant, so the store-zone day/phase is the same in every box TZ. */
const NOW = new Date("2026-11-30T03:00:00Z");

/**
 * Yesterday 18:02 on the PC's clock, relative to NOW in the box's own zone — the apply time is shown in PC-local
 * time (unlike today's hours, which use the store zone), so a fixed calendar date would be "today" west of UTC.
 */
const YESTERDAY_1802 = new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate() - 1, 18, 2).getTime();

function record(overrides: Partial<OpsApplyRecord> = {}): OpsApplyRecord {
  return {
    storeId: "store-1",
    at: YESTERDAY_1802,
    ok: true,
    total: 12,
    failedIds: [],
    scheduleFingerprint: scheduleFingerprint(SCHEDULE.days),
    ...overrides,
  };
}

/** The summary item holding `text`, once it has rendered. */
async function itemWith(text: string | RegExp): Promise<HTMLElement> {
  return (await screen.findByText(text)).closest("[data-tone]") as HTMLElement;
}

describe("OperatingHoursSummary", () => {
  beforeEach(() => {
    invoke.mockReset();
    localStorage.clear();
    useNavigationRequestStore.setState({ request: null });
    // Monday 2026-11-30, 12:00 in Seoul. Only `Date` is faked so Testing Library's waits still run.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
    localStorage.clear();
  });

  it("shows today's hours in the store's zone, the server source and a complete device apply", async () => {
    backend();
    writeApplyRecord(record());
    render(<OperatingHoursSummary />);

    expect(await screen.findByText("오늘 09:00–22:00 · 영업 중")).toBeInTheDocument();
    expect(await itemWith(/^서버 기준 · \d\d:\d\d 확인$/)).toHaveAttribute("data-tone", "neutral");
    expect(await itemWith("장치 적용 완료 · 어제 18:02 (12/12대)")).toHaveAttribute("data-tone", "neutral");
  });

  it("wraps whole items inside the flexible area instead of ellipsizing, with the button out of the flow", async () => {
    backend();
    writeApplyRecord(record());
    render(<OperatingHoursSummary />);

    const apply = await itemWith("장치 적용 완료 · 어제 18:02 (12/12대)");
    expect(apply).toHaveClass("whitespace-nowrap");
    expect(screen.getByText("장치 적용 완료 · 어제 18:02 (12/12대)")).not.toHaveClass("truncate");
    expect(await itemWith(/^서버 기준 · \d\d:\d\d 확인$/)).toHaveClass("whitespace-nowrap");
    const row = apply.parentElement!;
    expect(row).toHaveClass("flex-1", "min-w-0", "flex-wrap");
    expect(row.parentElement).not.toHaveClass("flex-wrap");
    expect(row.parentElement).toHaveClass("items-center");
    expect(row.querySelector(".truncate")).toBeNull();
    const buttons = screen.getByRole("button", { name: "운영시간 열기" }).parentElement!;
    expect(buttons).toHaveClass("shrink-0", "whitespace-nowrap");
    expect(row.contains(buttons)).toBe(false);
  });

  it("uses a non-Seoul store zone for the day and phase", async () => {
    // Seoul Monday noon is Sunday 22:00 in New York — the store's closed day.
    backend({ load: { ...FROM_SERVER, schedule: { ...SCHEDULE, timezone: "America/New_York" } } });
    render(<OperatingHoursSummary />);

    expect(await screen.findByText("오늘 휴무")).toBeInTheDocument();
  });

  // Monday 16:30 UTC: 09:30 (open) at a fixed UTC-7, 08:30 (before opening) on a UTC-8 clock.
  it.each([
    ["the PC's zone, a candidate for the offset", "store-1", "America/Los_Angeles", "영업 전"],
    ["the fixed offset when the PC's zone is not a candidate", "store-1", "Asia/Seoul", "영업 중"],
    ["the fixed offset when the store's country rules the PC's zone out", "store-1", "America/Tijuana", "영업 중"],
    ["no country from another store's settings", "store-2", "America/Tijuana", "영업 전"],
  ])("reads an ambiguous offset on %s", async (_name, storeId, pingTimeZoneId, phase) => {
    vi.setSystemTime(new Date("2026-11-30T16:30:00Z"));
    backend({
      storeId,
      storeCountryCode: "US",
      pingTimeZoneId,
      load: { ...FROM_SERVER, schedule: { ...SCHEDULE, timezone: "-7" } },
    });
    render(<OperatingHoursSummary />);

    expect(await screen.findByText(`오늘 09:00–22:00 · ${phase}`)).toBeInTheDocument();
  });

  it("marks a cached schedule with the caution tone and an icon", async () => {
    backend({ load: { ...FROM_SERVER, fromCache: true } });
    render(<OperatingHoursSummary />);

    const item = await itemWith("오프라인 캐시 기준");
    expect(item).toHaveAttribute("data-tone", "caution");
    expect(item.querySelector("svg")).not.toBeNull();
    expect(screen.getByText("오늘 09:00–22:00 · 영업 중")).toBeInTheDocument();
  });

  it.each([
    ["an unsuccessful load", { ...FROM_SERVER, success: false, schedule: null, message: "down" }],
    ["a rejected load", new Error("network")],
  ])("shows the fault tone after %s", async (_name, load) => {
    backend({ load });
    render(<OperatingHoursSummary />);

    expect(await itemWith("운영시간을 불러오지 못했습니다")).toHaveAttribute("data-tone", "fault");
    expect(screen.queryByText(/^오늘 /)).toBeNull();
  });

  it("does not call the server when no store is configured, and links to server setup", async () => {
    backend({ storeId: "  " });
    render(<OperatingHoursSummary />);

    expect(await screen.findByText("서버 설정 전")).toBeInTheDocument();
    expect(invoke.mock.calls.map(([command]) => command)).toEqual(["backend_get_settings"]);
    fireEvent.click(screen.getByRole("button", { name: "서버 설정하기" }));
    expect(useNavigationRequestStore.getState().request?.to).toBe("/setup/server");
  });

  it("flags a partial apply with the failed count", async () => {
    backend();
    writeApplyRecord(record({ ok: false, failedIds: [3, 7, 9] }));
    render(<OperatingHoursSummary />);

    const item = await itemWith(/3대 실패/);
    expect(item).toHaveAttribute("data-tone", "caution");
    expect(item).toHaveTextContent("장치 적용 · 어제 18:02 · 3대 실패 (9/12대)");
  });

  it("asks for a re-apply when the server schedule no longer matches what was written", async () => {
    backend();
    writeApplyRecord(record({ scheduleFingerprint: "00000000" }));
    render(<OperatingHoursSummary />);

    expect(await itemWith("서버 시간이 바뀌었습니다 · 장치에 다시 적용이 필요합니다")).toHaveAttribute("data-tone", "caution");
  });

  it.each([
    ["no record", null],
    ["another store's record", record({ storeId: "store-2" })],
  ])("gives a neutral hint with %s", async (_name, saved) => {
    backend();
    if (saved) writeApplyRecord(saved);
    render(<OperatingHoursSummary />);

    expect(await itemWith("아직 장치에 적용한 기록이 없습니다")).toHaveAttribute("data-tone", "neutral");
  });

  it("sends no serial command — only the settings and server-schedule reads", async () => {
    backend();
    render(<OperatingHoursSummary />);
    await screen.findByText("오늘 09:00–22:00 · 영업 중");

    expect(new Set(invoke.mock.calls.map(([command]) => command))).toEqual(
      new Set(["backend_get_settings", "ops_load_from_server", "get_app_settings"]),
    );
  });

  it("opens operating hours through the guarded navigation request", async () => {
    backend();
    render(<OperatingHoursSummary />);
    const region = await screen.findByRole("region", { name: "운영시간 요약" });

    fireEvent.click(within(region).getByRole("button", { name: "운영시간 열기" }));

    expect(useNavigationRequestStore.getState().request?.to).toBe("/setup/hours");
  });
});
