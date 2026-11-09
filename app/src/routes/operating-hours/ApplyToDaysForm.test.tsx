import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import i18n from "@/i18n";
import enJson from "@/i18n/en.json";
import koJson from "@/i18n/ko.json";
import { opsPushToServer, opsSendToDevice, opsSendToDeviceRange } from "@/ipc/operatingHours";
import { getTopic } from "@/manual";
import { useOperatingHoursStore, type OpsServerDay } from "@/stores/operatingHoursStore";
import { ServerPane } from "./ServerPane";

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

/** Mon–Fri 09:00–22:00, Sat 10:00–18:00, Sun closed (its stored times are the 09:00–22:00 default). */
const WEEK: OpsServerDay[] = [
  ...(["MON", "TUE", "WED", "THU", "FRI"] as const).map((dayKey) => ({
    dayKey,
    openMinutes: 540,
    closeMinutes: 1320,
    isClosed: false,
  })),
  { dayKey: "SAT", openMinutes: 600, closeMinutes: 1080, isClosed: false },
  { dayKey: "SUN", openMinutes: 540, closeMinutes: 1320, isClosed: true },
];

const FORM_TITLE = "시간을 먼저 입력하고, 적용할 요일을 고르세요";
const CLOSED_SWITCH = "휴무로 적용";

function form() {
  return within(screen.getByRole("group", { name: FORM_TITLE }));
}

function enterTime(open: string, close: string) {
  fireEvent.change(form().getByLabelText("오픈"), { target: { value: open } });
  fireEvent.change(form().getByLabelText("마감"), { target: { value: close } });
}

function pickDays(...days: string[]) {
  for (const day of days) {
    fireEvent.click(form().getByRole("button", { name: day }));
  }
}

function applyButton() {
  return form().getByRole("button", { name: "선택한 요일에 적용" });
}

/** What a day's row in the table shows: `[open, close, closed]`. The day's chip is a button, its row label is not. */
function rowShows(day: string): [string, string, boolean] {
  const label = screen.getAllByText(day).find((element) => element.closest("button") === null)!;
  const row = label.parentElement!;
  const [open, close] = Array.from(row.querySelectorAll<HTMLInputElement>('input[type="time"]')).map(
    (input) => input.value,
  );
  return [open, close, within(row).getByRole("switch").getAttribute("aria-checked") === "true"];
}

describe("ApplyToDaysForm — enter the time first, then pick the days", () => {
  beforeEach(() => {
    useOperatingHoursStore.getState().reset();
    useOperatingHoursStore.setState({ serverDays: WEEK });
    vi.mocked(opsPushToServer).mockClear();
    vi.mocked(opsSendToDevice).mockClear();
    vi.mocked(opsSendToDeviceRange).mockClear();
  });

  it("starts with empty time fields, no day picked and apply off, over rows that are untouched", () => {
    render(<ServerPane />);

    expect(form().getByLabelText("오픈")).toHaveValue("");
    expect(form().getByLabelText("마감")).toHaveValue("");
    expect(form().getByRole("switch", { name: CLOSED_SWITCH })).toHaveAttribute("aria-checked", "false");
    const chips = within(form().getByRole("group", { name: "적용할 요일" })).getAllByRole("button");
    expect(chips.map((chip) => chip.textContent)).toEqual(["월", "화", "수", "목", "금", "토", "일"]);
    expect(chips.every((chip) => chip.getAttribute("aria-pressed") === "false")).toBe(true);
    expect(applyButton()).toBeDisabled();
    expect(rowShows("월")).toEqual(["09:00", "22:00", false]);
  });

  it("writes the entered time to the days picked afterwards, and leaves the unpicked days as they were", () => {
    render(<ServerPane />);

    enterTime("11:00", "19:00");
    pickDays("월", "수", "일");
    fireEvent.click(applyButton());

    expect(rowShows("월")).toEqual(["11:00", "19:00", false]);
    expect(rowShows("수")).toEqual(["11:00", "19:00", false]);
    // Sunday was closed: a time applied to it opens it.
    expect(rowShows("일")).toEqual(["11:00", "19:00", false]);
    expect(rowShows("화")).toEqual(["09:00", "22:00", false]);
    expect(rowShows("목")).toEqual(["09:00", "22:00", false]);
    expect(rowShows("금")).toEqual(["09:00", "22:00", false]);
    expect(rowShows("토")).toEqual(["10:00", "18:00", false]);
  });

  it("changes nothing while days are only being picked", () => {
    render(<ServerPane />);

    enterTime("11:00", "19:00");
    pickDays("월", "화");

    expect(form().getByRole("button", { name: "월" })).toHaveAttribute("aria-pressed", "true");
    expect(form().getByRole("button", { name: "수" })).toHaveAttribute("aria-pressed", "false");
    expect(useOperatingHoursStore.getState().serverDays).toEqual(WEEK);
    expect(rowShows("월")).toEqual(["09:00", "22:00", false]);
  });

  it("lets a picked day be un-picked before applying", () => {
    render(<ServerPane />);

    enterTime("11:00", "19:00");
    pickDays("월", "화");
    pickDays("월");
    fireEvent.click(applyButton());

    expect(rowShows("화")).toEqual(["11:00", "19:00", false]);
    expect(rowShows("월")).toEqual(["09:00", "22:00", false]);
  });

  it("keeps apply off until there is a time (both fields, or 휴무) and at least one picked day", () => {
    render(<ServerPane />);

    pickDays("월");
    expect(applyButton()).toBeDisabled(); // a day, no time

    fireEvent.change(form().getByLabelText("오픈"), { target: { value: "10:00" } });
    expect(applyButton()).toBeDisabled(); // half a time

    fireEvent.change(form().getByLabelText("마감"), { target: { value: "20:00" } });
    expect(applyButton()).toBeEnabled();

    pickDays("월");
    expect(applyButton()).toBeDisabled(); // a time, no day

    pickDays("화");
    expect(applyButton()).toBeEnabled();

    fireEvent.change(form().getByLabelText("마감"), { target: { value: "" } });
    expect(applyButton()).toBeDisabled(); // the time was cleared again

    fireEvent.click(form().getByRole("switch", { name: CLOSED_SWITCH }));
    expect(applyButton()).toBeEnabled(); // 휴무 needs no time
  });

  it("does not turn a cleared time field into 00:00 on the days", () => {
    render(<ServerPane />);

    enterTime("11:00", "19:00");
    fireEvent.change(form().getByLabelText("오픈"), { target: { value: "" } });
    pickDays("월");

    expect(applyButton()).toBeDisabled();
    fireEvent.click(applyButton());
    expect(rowShows("월")).toEqual(["09:00", "22:00", false]);
  });

  it("closes the picked days with 휴무로 적용, leaving their stored times and the other days alone", () => {
    render(<ServerPane />);

    fireEvent.click(form().getByRole("switch", { name: CLOSED_SWITCH }));
    expect(form().getByLabelText("오픈")).toBeDisabled();
    expect(form().getByLabelText("마감")).toBeDisabled();
    pickDays("토", "일");
    fireEvent.click(applyButton());

    expect(rowShows("토")).toEqual(["10:00", "18:00", true]);
    expect(rowShows("일")).toEqual(["09:00", "22:00", true]);
    expect(rowShows("금")).toEqual(["09:00", "22:00", false]);
    expect(useOperatingHoursStore.getState().serverDays.find((day) => day.dayKey === "SAT")).toEqual({
      dayKey: "SAT",
      openMinutes: 600,
      closeMinutes: 1080,
      isClosed: true,
    });
  });

  it("keeps the typed time while 휴무로 적용 is on, for when it is turned off again", () => {
    render(<ServerPane />);

    enterTime("10:00", "20:00");
    fireEvent.click(form().getByRole("switch", { name: CLOSED_SWITCH }));
    fireEvent.click(form().getByRole("switch", { name: CLOSED_SWITCH }));

    expect(form().getByLabelText("오픈")).toBeEnabled();
    expect(form().getByLabelText("오픈")).toHaveValue("10:00");
    expect(form().getByLabelText("마감")).toHaveValue("20:00");
  });

  it("clears the picked days after applying but keeps the time, so the next batch is a fresh pick", () => {
    render(<ServerPane />);

    enterTime("11:00", "19:00");
    pickDays("월", "화");
    fireEvent.click(applyButton());

    const chips = within(form().getByRole("group", { name: "적용할 요일" })).getAllByRole("button");
    expect(chips.every((chip) => chip.getAttribute("aria-pressed") === "false")).toBe(true);
    expect(form().getByLabelText("오픈")).toHaveValue("11:00");
    expect(form().getByLabelText("마감")).toHaveValue("19:00");
    expect(applyButton()).toBeDisabled();

    // A second batch with another time reaches only its own days; the first batch is not re-applied.
    enterTime("12:00", "14:00");
    pickDays("토");
    fireEvent.click(applyButton());

    expect(rowShows("토")).toEqual(["12:00", "14:00", false]);
    expect(rowShows("월")).toEqual(["11:00", "19:00", false]);
    expect(rowShows("화")).toEqual(["11:00", "19:00", false]);
    expect(rowShows("수")).toEqual(["09:00", "22:00", false]);
  });

  it("leaves the rows editable one by one after a bulk apply", () => {
    render(<ServerPane />);

    enterTime("11:00", "19:00");
    pickDays("월", "화");
    fireEvent.click(applyButton());

    const label = screen.getAllByText("월").find((element) => element.closest("button") === null)!;
    const [mondayOpen] = Array.from(label.parentElement!.querySelectorAll<HTMLInputElement>('input[type="time"]'));
    fireEvent.change(mondayOpen, { target: { value: "07:30" } });

    expect(rowShows("월")).toEqual(["07:30", "19:00", false]);
    expect(rowShows("화")).toEqual(["11:00", "19:00", false]);
  });

  it("only edits the rows: applying saves nothing to the server and writes to no device", () => {
    render(<ServerPane />);

    enterTime("11:00", "19:00");
    pickDays("월", "화", "수", "목", "금", "토", "일");
    fireEvent.click(applyButton());

    expect(opsPushToServer).not.toHaveBeenCalled();
    expect(opsSendToDevice).not.toHaveBeenCalled();
    expect(opsSendToDeviceRange).not.toHaveBeenCalled();
    expect(useOperatingHoursStore.getState().loadStatus).toBe("idle");
  });
});

describe("ApplyToDaysForm — English labels", () => {
  beforeEach(() => {
    useOperatingHoursStore.getState().reset();
  });

  afterEach(async () => {
    await act(async () => {
      await i18n.changeLanguage("ko");
    });
  });

  it("is labelled in English too", async () => {
    await act(async () => {
      await i18n.changeLanguage("en");
    });

    render(<ServerPane />);

    const english = within(
      screen.getByRole("group", { name: "Enter the time first, then pick the days to apply it to" }),
    );
    expect(english.getByLabelText("Open")).toBeInTheDocument();
    expect(english.getByLabelText("Close")).toBeInTheDocument();
    expect(english.getByRole("switch", { name: "Apply as closed" })).toBeInTheDocument();
    expect(within(english.getByRole("group", { name: "Apply to" })).getAllByRole("button")).toHaveLength(7);
    expect(english.getByRole("button", { name: "Mon" })).toBeInTheDocument();
    expect(english.getByRole("button", { name: "Apply to selected days" })).toBeDisabled();
  });
});

describe("ApplyToDaysForm — the manual names its labels as the screen does", () => {
  it.each([
    ["ko", koJson],
    ["en", enJson],
  ] as const)("the operating-hours topic quotes the apply labels exactly (%s)", (lang, json) => {
    const { body } = getTopic(lang, "operating-hours")!;

    for (const key of ["OperatingHours_Apply_Closed", "OperatingHours_Apply_Days", "OperatingHours_Apply_Button"] as const) {
      expect(body).toContain(`**${json[key]}**`);
    }
  });
});
