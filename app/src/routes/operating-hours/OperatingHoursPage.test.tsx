import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { listen } from "@tauri-apps/api/event";
import { HelpSheet } from "@/components/HelpSheet";
import {
  deviceGetOperatingHours,
  opsLoadFromServer,
  opsPushToServer,
  opsSendToDevice,
  opsSendToDeviceRange,
} from "@/ipc/operatingHours";
import type { OperatingHoursLoadResultDto } from "@/ipc/OperatingHoursLoadResultDto";
import { backendGetSettings } from "@/ipc/backend";
import { getAppSettings } from "@/ipc/settings";
import { useHelpStore } from "@/stores/helpStore";
import { useOperatingHoursStore } from "@/stores/operatingHoursStore";
import { deferred } from "@/test/fixtures";
import { HoursTab } from "@/routes/setup/HoursTab";
import OperatingHoursRoute from "./index";
import { OPS_BULK_OPEN_KEY } from "./ServerPane";

vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

vi.mock("@/ipc/operatingHours", () => ({
  opsLoadFromServer: vi.fn().mockRejectedValue(new Error("no tauri backend")),
  opsPushToServer: vi.fn(),
  deviceGetOperatingHours: vi.fn().mockRejectedValue(new Error("no tauri backend")),
  opsSendToDevice: vi.fn(),
  opsSendToDeviceRange: vi.fn(),
  opsCompareDevice: vi.fn(),
  opsCompareDeviceRange: vi.fn(),
}));

vi.mock("@/ipc/settings", () => ({
  getAppSettings: vi.fn().mockRejectedValue(new Error("no tauri backend")),
}));

vi.mock("@/ipc/backend", () => ({
  backendGetSettings: vi.fn().mockRejectedValue(new Error("no tauri backend")),
}));

/** Lets the page's hydrate() → loadFromServer() chain (several awaited IPC calls) settle. */
async function flush() {
  for (let i = 0; i < 10; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

// The "여러 요일 한 번에" panel remembers being folded; every test starts from the default (open).
beforeEach(() => localStorage.removeItem(OPS_BULK_OPEN_KEY));

describe("Operating Hours — page composition", () => {
  beforeEach(() => {
    useOperatingHoursStore.getState().reset();
    vi.mocked(listen).mockResolvedValue(() => {});
  });

  it("composes the server pane and device pane (title now lives in the Setup tab bar, §A2)", async () => {
    render(<OperatingHoursRoute />);

    expect(screen.getByText("서버 마스터 스케줄")).toBeInTheDocument();
    expect(screen.getByText("장치 저장 스케줄")).toBeInTheDocument();
    // The server pane's own button, plus the device pane's retry beside the send buttons that are
    // still off because nothing has loaded yet.
    expect(screen.getAllByRole("button", { name: /서버에서 불러오기$/ })).toHaveLength(2);
    expect(screen.getByRole("button", { name: /서버로 전송$/ })).toBeInTheDocument();

    // Every day renders as a row label in the edit column, as the device row's label (sr-only from `lg`, where it
    // sits beside the edit row), and once more as a chip in the "enter the time, then pick the days" form.
    expect(screen.getAllByText("월")).toHaveLength(3);
    expect(screen.getAllByText("일")).toHaveLength(3);
    expect(screen.getByRole("group", { name: "시간을 먼저 입력하고, 적용할 요일을 고르세요" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "월" })).toBeInTheDocument();

    // Flushes the rejected hydrate()/loadFromServer() IPC calls (no Tauri backend in tests).
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
  });

  it("does not render a header back button (BLOCKED row — intentionally omitted)", async () => {
    render(<OperatingHoursRoute />);

    expect(screen.queryByRole("button", { name: /뒤로/ })).not.toBeInTheDocument();

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
  });
});

/** A server load that succeeds — the moment the removed countdown badge used to appear. */
const LOADED: OperatingHoursLoadResultDto = {
  success: true,
  fromCache: false,
  message: "Loaded operating hours from server.",
  code: null,
  schedule: {
    storeId: "store-1",
    storeName: "Store One",
    timezone: "Asia/Seoul",
    modifiedAt: null,
    checksum: 123,
    days: ["MON", "TUE", "WED", "THU", "FRI"]
      .map((dayOfWeek) => ({ dayOfWeek, openMinutes: 540, closeMinutes: 1320 }))
      .concat(["SAT", "SUN"].map((dayOfWeek) => ({ dayOfWeek, openMinutes: 0, closeMinutes: 0 }))),
  },
};

const TWO_HOURS_MS = 2 * 60 * 60 * 1000;

/**
 * The automatic operating-hours sync (a push to every device at startup and at each top of the
 * hour, with a countdown badge on this page) was removed: a schedule now reaches a device only
 * when the operator presses a send button. Opening the page only *loads* the server schedule.
 */
describe("Operating Hours — nothing sends a schedule on its own", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useOperatingHoursStore.getState().reset();
    vi.mocked(listen).mockReset();
    vi.mocked(listen).mockResolvedValue(() => {});
    vi.mocked(opsSendToDevice).mockClear();
    vi.mocked(opsSendToDeviceRange).mockClear();
    vi.mocked(opsLoadFromServer).mockClear();
    vi.mocked(opsLoadFromServer).mockResolvedValue(LOADED);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("listens only for batch progress — no countdown event to arm anything", async () => {
    render(<HoursTab />);
    await flush();

    expect(vi.mocked(listen).mock.calls.map(([event]) => event)).toEqual(["ops://batch-progress"]);
  });

  it("shows no auto-sync countdown after a successful server load, nor two hours of front-end timers later", async () => {
    render(<HoursTab />);
    await flush();

    // The load did succeed — this is the state the badge used to appear in. The page registers no
    // listener for the removed countdown event (see the test above), so nothing could arm it.
    expect(opsLoadFromServer).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/서버에서 로드됨/)).toBeInTheDocument();
    expect(screen.queryByText(/자동 동기화/)).not.toBeInTheDocument();

    await act(async () => {
      vi.advanceTimersByTime(TWO_HOURS_MS);
    });
    expect(screen.queryByText(/자동 동기화/)).not.toBeInTheDocument();
  });

  // Fake timers move only this page's own (front-end) timers. The removed hourly push ran in a Rust
  // tokio task, which no jsdom test can advance — that half is guarded by acc-backend's
  // `tests/no_auto_operating_hours_send.rs`.
  it("writes to no device on mount, on a successful load, or while front-end timers run for two hours", async () => {
    render(<HoursTab />);
    await flush();

    await act(async () => {
      vi.advanceTimersByTime(TWO_HOURS_MS);
    });

    expect(opsSendToDevice).not.toHaveBeenCalled();
    expect(opsSendToDeviceRange).not.toHaveBeenCalled();
  });
});

/** Monday opens at 10:00 — nothing the 09:00–22:00 defaults could produce, so it marks loaded data. */
const LOADED_MONDAY_AT_TEN: OperatingHoursLoadResultDto = {
  ...LOADED,
  schedule: {
    ...LOADED.schedule!,
    days: LOADED.schedule!.days.map((day) =>
      day.dayOfWeek === "MON" ? { ...day, openMinutes: 600, closeMinutes: 1200 } : day,
    ),
  },
};

const LOAD_FAILED: OperatingHoursLoadResultDto = {
  success: false,
  fromCache: false,
  message: "Backend is unreachable.",
  code: null,
  schedule: null,
};

/**
 * "스케줄 서버 로드가 실패하면 기본값 전송하지마" — the whole page, through the real store: a schedule
 * reaches a device only from a load that succeeded, never from the 09:00–22:00 rows the editor
 * starts with.
 */
describe("Operating Hours — a failed server load never reaches a device", () => {
  const SEND_ONE = /이 장치에 보내기$/;
  const SEND_ALL = /전체 전송$/;
  const LOAD_AGAIN = /서버에서 불러오기$/;
  const LOAD_FAILED_NOTE = /서버 운영시간을 확인하지 못해 장치로 보내지 않아요/;

  /** The device pane's retry — the note and the button share one box under the send buttons. */
  function deviceRetryButton() {
    const box = screen.getByText(LOAD_FAILED_NOTE).parentElement!;
    return within(box).getByRole("button", { name: LOAD_AGAIN });
  }

  async function pressBothSendButtons() {
    fireEvent.click(screen.getByRole("button", { name: SEND_ONE }));
    fireEvent.click(screen.getByRole("button", { name: SEND_ALL }));
    await flush();
  }

  beforeEach(() => {
    useOperatingHoursStore.getState().reset();
    vi.mocked(listen).mockReset();
    vi.mocked(listen).mockResolvedValue(() => {});
    vi.mocked(opsLoadFromServer).mockReset();
    vi.mocked(opsSendToDevice).mockReset();
    vi.mocked(opsSendToDeviceRange).mockReset();
    vi.mocked(deviceGetOperatingHours).mockReset();
    vi.mocked(deviceGetOperatingHours).mockResolvedValue({ success: false, schedule: null, message: "no response" });
  });

  it("a load that fails leaves the default rows on screen but the send buttons off, and nothing is sent", async () => {
    vi.mocked(opsLoadFromServer).mockResolvedValue(LOAD_FAILED);

    render(<OperatingHoursRoute />);
    await flush();

    // The editor shows the 09:00–22:00 defaults, and the server pane says the load failed…
    expect(screen.getAllByDisplayValue("09:00").length).toBeGreaterThan(0);
    expect(screen.getByText("서버에서 로드 실패")).toHaveAttribute(
      "title",
      "서버에서 로드 실패 · Backend is unreachable.",
    );
    // …so the buttons that would write them to a device are off, with the reason beside them.
    expect(screen.getByRole("button", { name: SEND_ONE })).toBeDisabled();
    expect(screen.getByRole("button", { name: SEND_ALL })).toBeDisabled();
    expect(screen.getByText(LOAD_FAILED_NOTE)).toBeInTheDocument();

    await pressBothSendButtons();

    expect(opsSendToDevice).not.toHaveBeenCalled();
    expect(opsSendToDeviceRange).not.toHaveBeenCalled();
  });

  it("a load call that throws is handled the same way", async () => {
    vi.mocked(opsLoadFromServer).mockRejectedValue(new Error("no tauri backend"));

    render(<OperatingHoursRoute />);
    await flush();

    expect(screen.getByRole("button", { name: SEND_ONE })).toBeDisabled();
    expect(screen.getByRole("button", { name: SEND_ALL })).toBeDisabled();
    expect(screen.getByText(LOAD_FAILED_NOTE)).toBeInTheDocument();

    await pressBothSendButtons();

    expect(opsSendToDevice).not.toHaveBeenCalled();
    expect(opsSendToDeviceRange).not.toHaveBeenCalled();
  });

  it("editing the default rows after a failed load does not turn the send buttons on", async () => {
    vi.mocked(opsLoadFromServer).mockResolvedValue(LOAD_FAILED);
    render(<OperatingHoursRoute />);
    await flush();

    fireEvent.change(screen.getAllByDisplayValue("09:00")[0], { target: { value: "10:00" } });
    await flush();

    expect(screen.getByRole("button", { name: SEND_ONE })).toBeDisabled();
    expect(screen.getByRole("button", { name: SEND_ALL })).toBeDisabled();
  });

  it("retrying from the note beside the send buttons loads again, and success turns them on", async () => {
    vi.mocked(opsLoadFromServer).mockResolvedValueOnce(LOAD_FAILED).mockResolvedValueOnce(LOADED_MONDAY_AT_TEN);
    render(<OperatingHoursRoute />);
    await flush();
    expect(screen.getByRole("button", { name: SEND_ONE })).toBeDisabled();

    fireEvent.click(deviceRetryButton());
    await flush();

    expect(opsLoadFromServer).toHaveBeenCalledTimes(2);
    expect(screen.getByDisplayValue("10:00")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: SEND_ONE })).toBeEnabled();
    expect(screen.getByRole("button", { name: SEND_ALL })).toBeEnabled();
    expect(screen.queryByText(LOAD_FAILED_NOTE)).not.toBeInTheDocument();
  });

  it("a successful load turns the send buttons on, and what is sent is what was loaded", async () => {
    vi.mocked(opsLoadFromServer).mockResolvedValue(LOADED_MONDAY_AT_TEN);
    vi.mocked(opsSendToDevice).mockResolvedValue({ deviceId: 1, success: true, checksum: 1, message: "OK" });
    render(<OperatingHoursRoute />);
    await flush();

    expect(screen.getByRole("button", { name: SEND_ONE })).toBeEnabled();
    expect(screen.getByRole("button", { name: SEND_ALL })).toBeEnabled();
    expect(screen.queryByText(LOAD_FAILED_NOTE)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: SEND_ONE }));
    await flush();

    expect(opsSendToDevice).toHaveBeenCalledTimes(1);
    expect(opsSendToDevice).toHaveBeenCalledWith(1, [
      { dayOfWeek: "MON", openMinutes: 600, closeMinutes: 1200 },
      ...["TUE", "WED", "THU", "FRI"].map((dayOfWeek) => ({ dayOfWeek, openMinutes: 540, closeMinutes: 1320 })),
      { dayOfWeek: "SAT", openMinutes: 0, closeMinutes: 0 },
      { dayOfWeek: "SUN", openMinutes: 0, closeMinutes: 0 },
    ]);
  });

  it("a schedule loaded from the cache counts: the buttons are on and the cache banner stays visible", async () => {
    vi.mocked(opsLoadFromServer).mockResolvedValue({
      ...LOADED_MONDAY_AT_TEN,
      fromCache: true,
      message: "Loaded operating hours from local cache.",
    });

    render(<OperatingHoursRoute />);
    await flush();

    expect(screen.getByText(/캐시에서 로드됨/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: SEND_ONE })).toBeEnabled();
    expect(screen.getByRole("button", { name: SEND_ALL })).toBeEnabled();
    expect(screen.queryByText(LOAD_FAILED_NOTE)).not.toBeInTheDocument();
  });

  it("a failed reload turns the buttons off again while the loaded rows stay on screen", async () => {
    vi.mocked(opsLoadFromServer).mockResolvedValueOnce(LOADED_MONDAY_AT_TEN).mockResolvedValueOnce(LOAD_FAILED);
    render(<OperatingHoursRoute />);
    await flush();
    expect(screen.getByRole("button", { name: SEND_ONE })).toBeEnabled();

    // "서버에서 불러오기" in the server pane — the only load button while the buttons are on.
    fireEvent.click(screen.getByRole("button", { name: LOAD_AGAIN }));
    await flush();

    expect(screen.getByDisplayValue("10:00")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: SEND_ONE })).toBeDisabled();
    expect(screen.getByRole("button", { name: SEND_ALL })).toBeDisabled();
    expect(screen.getByText(LOAD_FAILED_NOTE)).toBeInTheDocument();

    await pressBothSendButtons();

    expect(opsSendToDevice).not.toHaveBeenCalled();
    expect(opsSendToDeviceRange).not.toHaveBeenCalled();
  });
});

/**
 * "Enter the time first, then pick the days" — the whole page, through the real store. Applying a
 * time to days edits the rows the send buttons read; it writes nothing itself, and a schedule still
 * reaches a device only from a press on a send button after a load that succeeded.
 */
describe("Operating Hours — entering a time, then picking the days", () => {
  const SEND_ONE = /이 장치에 보내기$/;
  const SEND_ALL = /전체 전송$/;

  function applyTimeToDays(open: string, close: string, days: string[]) {
    const form = within(
      screen.getByRole("group", { name: "시간을 먼저 입력하고, 적용할 요일을 고르세요" }),
    );
    fireEvent.change(form.getByLabelText("오픈"), { target: { value: open } });
    fireEvent.change(form.getByLabelText("마감"), { target: { value: close } });
    for (const day of days) {
      fireEvent.click(form.getByRole("button", { name: day }));
    }
    fireEvent.click(form.getByRole("button", { name: "선택한 요일에 적용" }));
  }

  beforeEach(() => {
    useOperatingHoursStore.getState().reset();
    vi.mocked(listen).mockReset();
    vi.mocked(listen).mockResolvedValue(() => {});
    vi.mocked(opsLoadFromServer).mockReset();
    vi.mocked(opsPushToServer).mockReset();
    vi.mocked(opsSendToDevice).mockReset();
    vi.mocked(opsSendToDeviceRange).mockReset();
    vi.mocked(deviceGetOperatingHours).mockReset();
    vi.mocked(deviceGetOperatingHours).mockResolvedValue({ success: false, schedule: null, message: "no response" });
  });

  it("applying sends and saves nothing; the send button then carries exactly the applied days", async () => {
    vi.mocked(opsLoadFromServer).mockResolvedValue(LOADED);
    vi.mocked(opsSendToDevice).mockResolvedValue({ deviceId: 1, success: true, checksum: 1, message: "OK" });
    render(<OperatingHoursRoute />);
    await flush();

    applyTimeToDays("10:00", "20:00", ["월", "화"]);
    await flush();

    expect(opsSendToDevice).not.toHaveBeenCalled();
    expect(opsSendToDeviceRange).not.toHaveBeenCalled();
    expect(opsPushToServer).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: SEND_ONE }));
    await flush();

    expect(opsSendToDevice).toHaveBeenCalledTimes(1);
    expect(opsSendToDevice).toHaveBeenCalledWith(1, [
      { dayOfWeek: "MON", openMinutes: 600, closeMinutes: 1200 },
      { dayOfWeek: "TUE", openMinutes: 600, closeMinutes: 1200 },
      ...["WED", "THU", "FRI"].map((dayOfWeek) => ({ dayOfWeek, openMinutes: 540, closeMinutes: 1320 })),
      { dayOfWeek: "SAT", openMinutes: 0, closeMinutes: 0 },
      { dayOfWeek: "SUN", openMinutes: 0, closeMinutes: 0 },
    ]);
    expect(opsSendToDeviceRange).not.toHaveBeenCalled();
  });

  it("after a failed load, applying a time to days leaves both send buttons off and sends nothing", async () => {
    vi.mocked(opsLoadFromServer).mockResolvedValue(LOAD_FAILED);
    render(<OperatingHoursRoute />);
    await flush();

    applyTimeToDays("10:00", "20:00", ["월", "화", "수"]);
    await flush();

    expect(screen.getByRole("button", { name: SEND_ONE })).toBeDisabled();
    expect(screen.getByRole("button", { name: SEND_ALL })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: SEND_ONE }));
    fireEvent.click(screen.getByRole("button", { name: SEND_ALL }));
    await flush();

    expect(opsSendToDevice).not.toHaveBeenCalled();
    expect(opsSendToDeviceRange).not.toHaveBeenCalled();
    expect(opsPushToServer).not.toHaveBeenCalled();
  });
});

/**
 * The page loads the server schedule every time it opens, and that load replaces every row when it
 * lands — so an apply made in that window used to vanish (pstack N2). The whole page, through the
 * real store: the apply button and the table's fields stay off until the load has landed, and an
 * apply made after it stays.
 */
describe("Operating Hours — nothing applied while the page is still loading is lost", () => {
  const LOADING_REASON = "서버에서 불러오는 중에는 적용할 수 없어요.";

  beforeEach(() => {
    useOperatingHoursStore.getState().reset();
    vi.mocked(listen).mockReset();
    vi.mocked(listen).mockResolvedValue(() => {});
    vi.mocked(opsLoadFromServer).mockReset();
    vi.mocked(opsPushToServer).mockReset();
    vi.mocked(deviceGetOperatingHours).mockReset();
    vi.mocked(deviceGetOperatingHours).mockResolvedValue({ success: false, schedule: null, message: "no response" });
  });

  it("keeps apply and the table's fields off until the opening load lands, and an apply after that stays", async () => {
    const load = deferred<OperatingHoursLoadResultDto>();
    vi.mocked(opsLoadFromServer).mockReturnValue(load.promise);
    render(<OperatingHoursRoute />);
    await flush();
    expect(opsLoadFromServer).toHaveBeenCalledTimes(1);

    const form = within(screen.getByRole("group", { name: "시간을 먼저 입력하고, 적용할 요일을 고르세요" }));
    fireEvent.change(form.getByLabelText("오픈"), { target: { value: "07:00" } });
    fireEvent.change(form.getByLabelText("마감"), { target: { value: "19:00" } });
    fireEvent.click(form.getByRole("button", { name: "월" }));

    expect(screen.getByText(LOADING_REASON)).toBeInTheDocument();
    expect(form.getByRole("button", { name: "선택한 요일에 적용" })).toBeDisabled();
    // Monday's own open field — the first 09:00 on the page — is off as well.
    expect(screen.getAllByDisplayValue("09:00")[0]).toBeDisabled();

    await act(async () => {
      load.resolve(LOADED_MONDAY_AT_TEN);
    });
    await flush();

    expect(screen.queryByText(LOADING_REASON)).not.toBeInTheDocument();
    expect(screen.getByDisplayValue("10:00")).toBeInTheDocument(); // Monday as the server has it
    expect(form.getByRole("button", { name: "선택한 요일에 적용" })).toBeEnabled();

    fireEvent.click(form.getByRole("button", { name: "선택한 요일에 적용" }));

    expect(useOperatingHoursStore.getState().serverDays[0]).toEqual({
      dayKey: "MON",
      openMinutes: 420,
      closeMinutes: 1140,
      isClosed: false,
    });
    expect(opsPushToServer).not.toHaveBeenCalled();
  });
});

/**
 * The help sheet's links used to leave this page, and unmounting it `reset()`s the store: rows the
 * operator had edited but not pushed to the server vanished without a word. The whole path — the
 * real page, store and sheet. With unsaved edits the sheet asks first; "취소" keeps the page as it
 * was, and nothing in either answer saves or sends anything.
 */
describe("Operating Hours — the help sheet does not drop unsaved edits", () => {
  const QUESTION = "저장하지 않은 변경이 있어요";
  const MANUAL_PAGE = "매뉴얼 화면";

  function renderPageWithSheet() {
    return render(
      <MemoryRouter initialEntries={["/setup/hours"]}>
        <Routes>
          <Route path="/setup/hours" element={<HoursTab />} />
          <Route path="/manual/:topicId" element={<p>{MANUAL_PAGE}</p>} />
        </Routes>
        <HelpSheet />
      </MemoryRouter>,
    );
  }

  /** Monday's open time in the server pane — the first 09:00 on a page that just loaded 09:00–22:00. */
  function mondayOpen() {
    return screen.getAllByDisplayValue("09:00")[0];
  }

  /** The NOTE at the top of this page's help topic: a `manual:` link, the one that used to drop edits. */
  function pressNoteLink() {
    act(() => {
      useHelpStore.getState().open({ screenKey: "setup/hours" });
    });
    const link = document.querySelector<HTMLElement>(
      '[data-manual-link="operating-hours"][data-manual-anchor="장치에-보내기"]',
    )!;
    link.focus();
    fireEvent.click(link);
  }

  function expectNothingSentAnywhere() {
    expect(opsPushToServer).not.toHaveBeenCalled();
    expect(opsSendToDevice).not.toHaveBeenCalled();
    expect(opsSendToDeviceRange).not.toHaveBeenCalled();
  }

  beforeEach(() => {
    useOperatingHoursStore.getState().reset();
    vi.mocked(listen).mockReset();
    vi.mocked(listen).mockResolvedValue(() => {});
    vi.mocked(opsLoadFromServer).mockReset();
    vi.mocked(opsLoadFromServer).mockResolvedValue(LOADED);
    vi.mocked(opsPushToServer).mockReset();
    vi.mocked(opsSendToDevice).mockReset();
    vi.mocked(opsSendToDeviceRange).mockReset();
    vi.mocked(deviceGetOperatingHours).mockReset();
    vi.mocked(deviceGetOperatingHours).mockResolvedValue({ success: false, schedule: null, message: "no response" });
  });

  afterEach(() => {
    act(() => {
      useHelpStore.getState().close();
    });
  });

  it("asks first with an edited row, and 취소 keeps the same page, the same row and the sheet", async () => {
    renderPageWithSheet();
    await flush();
    const input = mondayOpen();
    fireEvent.change(input, { target: { value: "07:00" } });

    pressNoteLink();

    expect(screen.getByRole("dialog", { name: QUESTION })).toBeInTheDocument();
    expect(screen.queryByText(MANUAL_PAGE)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "취소" }));
    await flush();

    expect(screen.queryByRole("dialog", { name: QUESTION })).not.toBeInTheDocument();
    expect(screen.queryByText(MANUAL_PAGE)).not.toBeInTheDocument();
    // The very element the operator typed into, not a remounted page that reloaded 09:00.
    expect(screen.getByDisplayValue("07:00")).toBe(input);
    expect(opsLoadFromServer).toHaveBeenCalledTimes(1);
    expect(useHelpStore.getState().topicId).toBe("operating-hours");
    expectNothingSentAnywhere();
  });

  it("이동 leaves for the manual as before: the page unmounts and its edits go", async () => {
    renderPageWithSheet();
    await flush();
    fireEvent.change(mondayOpen(), { target: { value: "07:00" } });
    pressNoteLink();

    fireEvent.click(screen.getByRole("button", { name: "이동" }));
    await flush();

    expect(screen.getByText(MANUAL_PAGE)).toBeInTheDocument();
    expect(screen.queryByText("서버 마스터 스케줄")).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(useHelpStore.getState().topicId).toBeNull();
    // `reset()` on unmount: nothing of the edit is left for the next visit.
    expect(useOperatingHoursStore.getState().schedule).toBeNull();
    expect(useOperatingHoursStore.getState().serverDays.find((day) => day.dayKey === "MON")?.openMinutes).toBe(540);
    expectNothingSentAnywhere();
  });

  it("does not ask when nothing was edited: the link goes straight to the manual", async () => {
    renderPageWithSheet();
    await flush();

    pressNoteLink();
    await flush();

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByText(MANUAL_PAGE)).toBeInTheDocument();
    expectNothingSentAnywhere();
  });

  it("does not ask for an edit that was already pushed to the server", async () => {
    vi.mocked(opsPushToServer).mockResolvedValue({
      ...LOADED,
      schedule: {
        ...LOADED.schedule!,
        days: LOADED.schedule!.days.map((day) =>
          day.dayOfWeek === "MON" ? { ...day, openMinutes: 420 } : day,
        ),
      },
    });
    renderPageWithSheet();
    await flush();
    fireEvent.change(mondayOpen(), { target: { value: "07:00" } });
    fireEvent.click(screen.getByRole("button", { name: /서버로 전송$/ }));
    await flush();
    expect(opsPushToServer).toHaveBeenCalledTimes(1);
    expect(screen.getByDisplayValue("07:00")).toBeInTheDocument();

    pressNoteLink();
    await flush();

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByText(MANUAL_PAGE)).toBeInTheDocument();
  });
});

/**
 * The whole page, through the real store: a row that opens and closes at the same minute is flagged
 * in the server pane, and "서버로 전송" and both device send buttons stay off until it is fixed. The
 * "휴무" switch is the way to close a day — nothing on the page turns 00:00–00:00 into one.
 */
describe("Operating Hours — a day that opens and closes at the same minute blocks every write", () => {
  const SEND_ONE = /이 장치에 보내기$/;
  const SEND_ALL = /전체 전송$/;
  const PUSH = /서버로 전송$/;
  const ROW_MESSAGE = "여는 시간과 닫는 시간이 같아요. 휴무로 지정하려면 '휴무' 스위치를 사용하세요.";
  /** The server pane's message, under its table, for any day: matched on an element's own text. */
  const anyRowMessage = (content: string) => content.endsWith(ROW_MESSAGE);
  const DEVICE_NOTE = /서버 마스터 스케줄에 여는 시간과 닫는 시간이 같은 요일이 있어 장치로 보내지 않아요/;
  const INVALID_DEVICE_NOTE = /서버 마스터 스케줄에 시간이 잘못된 요일/;

  /** Monday's row in the server pane — the one `월` label whose row holds time fields. */
  function mondayRow(): HTMLElement {
    const label = screen
      .getAllByText("월")
      .find((element) => element.closest("button") === null && element.parentElement?.querySelector('input[placeholder="HH:MM"]'));
    return label!.parentElement!;
  }

  function mondayFields(): HTMLInputElement[] {
    return Array.from(mondayRow().querySelectorAll<HTMLInputElement>('input[placeholder="HH:MM"]'));
  }

  function expectAllWritesOn() {
    expect(screen.getByRole("button", { name: PUSH })).toBeEnabled();
    expect(screen.getByRole("button", { name: SEND_ONE })).toBeEnabled();
    expect(screen.getByRole("button", { name: SEND_ALL })).toBeEnabled();
    expect(screen.queryByText(anyRowMessage)).not.toBeInTheDocument();
    expect(screen.queryByText(DEVICE_NOTE)).not.toBeInTheDocument();
  }

  beforeEach(() => {
    useOperatingHoursStore.getState().reset();
    vi.mocked(listen).mockReset();
    vi.mocked(listen).mockResolvedValue(() => {});
    vi.mocked(opsLoadFromServer).mockReset();
    vi.mocked(opsLoadFromServer).mockResolvedValue(LOADED);
    vi.mocked(opsPushToServer).mockReset();
    vi.mocked(opsSendToDevice).mockReset();
    vi.mocked(opsSendToDevice).mockResolvedValue({ deviceId: 1, success: true, checksum: 1, message: "OK" });
    vi.mocked(opsSendToDeviceRange).mockReset();
    vi.mocked(deviceGetOperatingHours).mockReset();
    vi.mocked(deviceGetOperatingHours).mockResolvedValue({ success: false, schedule: null, message: "no response" });
  });

  it("clearing a row's two fields leaves them empty: flagged, every write off, and the 휴무 switch is the way out", async () => {
    render(<OperatingHoursRoute />);
    await flush();
    expectAllWritesOn();

    for (const field of mondayFields()) {
      fireEvent.change(field, { target: { value: "" } });
      fireEvent.blur(field);
    }
    await flush();

    // Not 00:00–00:00 any more: the fields stay empty, flagged on one line right under the row, still an open day —
    // and every button that would write the row's last good hours is off.
    expect(mondayFields().map((field) => field.value)).toEqual(["", ""]);
    expect(screen.getByText("오픈·마감: HH:MM 형식(00:00–23:59)으로 입력해 주세요")).toBeInTheDocument();
    // The device column keeps level with it: one spacer under its Monday row, none elsewhere.
    expect(screen.getAllByTestId("ops-device-bad-field-spacer")).toHaveLength(1);
    expect(within(mondayRow()).getByRole("switch")).toHaveAttribute("aria-checked", "false");
    expect(screen.getByRole("button", { name: PUSH })).toBeDisabled();
    expect(screen.getByRole("button", { name: SEND_ONE })).toBeDisabled();
    expect(screen.getByRole("button", { name: SEND_ALL })).toBeDisabled();
    expect(screen.getByText(INVALID_DEVICE_NOTE)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: PUSH }));
    fireEvent.click(screen.getByRole("button", { name: SEND_ONE }));
    fireEvent.click(screen.getByRole("button", { name: SEND_ALL }));
    await flush();

    expect(opsPushToServer).not.toHaveBeenCalled();
    expect(opsSendToDevice).not.toHaveBeenCalled();
    expect(opsSendToDeviceRange).not.toHaveBeenCalled();

    // The switch closes the day on purpose; only then is a closed Monday (0/0) what goes out.
    fireEvent.click(within(mondayRow()).getByRole("switch"));
    await flush();

    expectAllWritesOn();
    fireEvent.click(screen.getByRole("button", { name: SEND_ONE }));
    await flush();

    expect(opsSendToDevice).toHaveBeenCalledTimes(1);
    expect(opsSendToDevice).toHaveBeenCalledWith(1, [
      { dayOfWeek: "MON", openMinutes: 0, closeMinutes: 0 },
      ...["TUE", "WED", "THU", "FRI"].map((dayOfWeek) => ({ dayOfWeek, openMinutes: 540, closeMinutes: 1320 })),
      { dayOfWeek: "SAT", openMinutes: 0, closeMinutes: 0 },
      { dayOfWeek: "SUN", openMinutes: 0, closeMinutes: 0 },
    ]);
  });

  it("an equal pair typed into the weekday form never reaches the rows, so nothing is blocked", async () => {
    render(<OperatingHoursRoute />);
    await flush();
    const form = within(screen.getByRole("group", { name: "시간을 먼저 입력하고, 적용할 요일을 고르세요" }));

    fireEvent.change(form.getByLabelText("오픈"), { target: { value: "00:00" } });
    fireEvent.change(form.getByLabelText("마감"), { target: { value: "00:00" } });
    fireEvent.click(form.getByRole("button", { name: "월" }));
    await flush();

    expect(form.getByRole("button", { name: "선택한 요일에 적용" })).toBeDisabled();
    expect(form.getByText(/여는 시간과 닫는 시간이 같아요/)).toBeInTheDocument();
    // The form refuses before any row changes: Monday is as loaded, the writes stay on.
    expect(mondayFields().map((field) => field.value)).toEqual(["09:00", "22:00"]);
    expect(screen.getByRole("button", { name: PUSH })).toBeEnabled();
    expect(screen.getByRole("button", { name: SEND_ONE })).toBeEnabled();
  });
});

/**
 * v2 R2 — one card, two columns. The device column compares against the values on screen (what a
 * send would write), so an edit re-marks the device rows at once; every write sits in the sticky bar.
 */
describe("Operating Hours — one card, live device marks, write bar (v2 R2)", () => {
  /** A device open 09:00–22:00 all week; the loaded schedule closes Saturday and Sunday. */
  const DEVICE_ALL_WEEK = {
    success: true,
    message: "OK",
    schedule: {
      timezoneOffsetMinutes: 540,
      checksum: 1,
      days: ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"].map((dayOfWeek) => ({
        dayOfWeek,
        openMinutes: 540,
        closeMinutes: 1320,
      })),
    },
  };

  /** The edit column's row for a day — the one label of that day whose row holds time fields. */
  function editRow(day: string): HTMLElement {
    const label = screen
      .getAllByText(day)
      .find((element) => element.closest("button") === null && element.parentElement?.querySelector('input[placeholder="HH:MM"]'));
    return label!.parentElement!;
  }

  beforeEach(() => {
    useOperatingHoursStore.getState().reset();
    vi.mocked(listen).mockReset();
    vi.mocked(listen).mockResolvedValue(() => {});
    vi.mocked(opsLoadFromServer).mockReset();
    vi.mocked(opsLoadFromServer).mockResolvedValue(LOADED);
    vi.mocked(deviceGetOperatingHours).mockReset();
    vi.mocked(deviceGetOperatingHours).mockResolvedValue(DEVICE_ALL_WEEK);
  });

  it("re-marks the device fields as soon as a row is edited", async () => {
    render(<OperatingHoursRoute />);
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "장치 값 다시 읽기" }));
    await flush();

    // Saturday and Sunday are closed on screen but open on the device.
    expect(screen.getAllByText("휴무여부 다름")).toHaveLength(2);
    expect(screen.queryByText("마감 다름")).not.toBeInTheDocument();

    fireEvent.change(within(editRow("월")).getByLabelText("월 마감"), { target: { value: "21:30" } });
    fireEvent.click(within(editRow("일")).getByRole("switch"));

    expect(screen.getByText("마감 다름")).toBeInTheDocument();
    expect(screen.getAllByText("휴무여부 다름")).toHaveLength(1);
  });

  it("puts 서버로 전송 and the two device sends in the sticky write bar, names and gating unchanged", async () => {
    render(<OperatingHoursRoute />);
    await flush();

    for (const name of [/서버로 전송$/, /이 장치에 보내기$/, /전체 전송$/]) {
      const button = screen.getByRole("button", { name });
      expect(button.closest(".sticky")).not.toBeNull();
      expect(button).toBeEnabled();
    }
    // 서버에서 불러오기 reads, so it stays in the card head, not the bar.
    expect(screen.getByRole("button", { name: /서버에서 불러오기$/ }).closest(".sticky")).toBeNull();

    // Equal times still hold every write off.
    fireEvent.change(within(editRow("월")).getByLabelText("월 마감"), { target: { value: "09:00" } });
    for (const name of [/서버로 전송$/, /이 장치에 보내기$/, /전체 전송$/]) {
      expect(screen.getByRole("button", { name })).toBeDisabled();
    }
  });
});

/** Spec R3 (N3) — Ctrl+Z belongs to the edit column: pressed with focus in the device column it does nothing. */
describe("Operating Hours — Ctrl+Z only inside the edit column", () => {
  beforeEach(() => {
    useOperatingHoursStore.getState().reset();
  });

  it("undoes from a time field, and leaves the rows alone from the device column", async () => {
    render(<OperatingHoursRoute />);
    await flush();
    fireEvent.change(screen.getByLabelText("월 오픈"), { target: { value: "10:30" } });

    const notPrevented = fireEvent.keyDown(screen.getByRole("combobox", { name: "읽을 장치 ID" }), { key: "z", ctrlKey: true });
    expect(notPrevented).toBe(true);
    expect(screen.getByLabelText("월 오픈")).toHaveValue("10:30");

    fireEvent.keyDown(screen.getByLabelText("화 마감"), { key: "z", ctrlKey: true });
    expect(screen.getByLabelText("월 오픈")).not.toHaveValue("10:30");
  });
});


/** q10-c8-4 — leaving before `hydrate()` resolves starts no server load for the page that is gone. */
describe("Operating Hours — hydrate then load, only while the page is there (q10-c8-4)", () => {
  beforeEach(() => {
    useOperatingHoursStore.getState().reset();
    vi.mocked(listen).mockResolvedValue(() => {});
    vi.mocked(opsLoadFromServer).mockClear();
  });

  afterEach(() => {
    vi.mocked(getAppSettings).mockRejectedValue(new Error("no tauri backend"));
  });

  it("does not call loadFromServer when the page unmounts before hydrate resolves", async () => {
    const settings = deferred<Awaited<ReturnType<typeof getAppSettings>>>();
    vi.mocked(getAppSettings).mockReturnValue(settings.promise);
    // Resolved, so `Promise.all` waits on the settings above rather than failing fast.
    vi.mocked(backendGetSettings).mockResolvedValueOnce({ storeId: "S-1" } as Awaited<ReturnType<typeof backendGetSettings>>);
    const { unmount } = render(<OperatingHoursRoute />);
    await flush();
    expect(opsLoadFromServer).not.toHaveBeenCalled();

    unmount();
    settings.reject(new Error("late"));
    await flush();

    expect(opsLoadFromServer).not.toHaveBeenCalled();
  });

  it("still loads once hydrate resolves while the page is open", async () => {
    render(<OperatingHoursRoute />);
    await flush();

    expect(opsLoadFromServer).toHaveBeenCalledTimes(1);
  });
});
