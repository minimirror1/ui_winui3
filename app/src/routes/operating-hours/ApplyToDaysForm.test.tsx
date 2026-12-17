import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import i18n from "@/i18n";
import enJson from "@/i18n/en.json";
import koJson from "@/i18n/ko.json";
import { opsLoadFromServer, opsPushToServer, opsSendToDevice, opsSendToDeviceRange } from "@/ipc/operatingHours";
import type { OperatingHoursLoadResultDto } from "@/ipc/OperatingHoursLoadResultDto";
import { getTopic } from "@/manual";
import { useOperatingHoursStore, type OpsServerDay } from "@/stores/operatingHoursStore";
import { deferred, describedByIds } from "@/test/fixtures";
import { OPS_BULK_OPEN_KEY, ServerPane } from "./ServerPane";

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

const FORM_TITLE = "시간을 먼저 입력하고, 적용할 요일을 고르십시오";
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
  const [open, close] = Array.from(row.querySelectorAll<HTMLInputElement>('input[placeholder="HH:MM"]')).map(
    (input) => input.value,
  );
  return [open, close, within(row).getByRole("switch").getAttribute("aria-checked") === "true"];
}

// The "여러 요일 한 번에" panel remembers being folded; every test starts from the default (open).
beforeEach(() => localStorage.removeItem(OPS_BULK_OPEN_KEY));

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
    const [mondayOpen] = Array.from(label.parentElement!.querySelectorAll<HTMLInputElement>('input[placeholder="HH:MM"]'));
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

/**
 * 00:00–00:00 is how the wire says "closed" — there is no closed flag — and an equal non-zero pair
 * has no meaning of its own. So the form does not take two equal times as a time: apply stays off,
 * a message points at the "휴무로 적용" switch, and nothing closes the days on the operator's behalf.
 */
describe("ApplyToDaysForm — two equal times are not a time", () => {
  const EQUAL_TIMES_MESSAGE = "여는 시간과 닫는 시간이 같습니다. 휴무로 지정하려면 '휴무로 적용' 스위치를 사용하십시오.";

  beforeEach(() => {
    useOperatingHoursStore.getState().reset();
    useOperatingHoursStore.setState({ serverDays: WEEK });
    vi.mocked(opsPushToServer).mockClear();
    vi.mocked(opsSendToDevice).mockClear();
    vi.mocked(opsSendToDeviceRange).mockClear();
  });

  it.each([
    ["00:00", "00:00"],
    ["09:00", "09:00"],
    ["23:59", "23:59"],
  ])("keeps apply off for %s–%s, says why, and writes nothing to the days", (open, close) => {
    render(<ServerPane />);

    enterTime(open, close);
    pickDays("월", "화");

    expect(applyButton()).toBeDisabled();
    const message = form().getByText(EQUAL_TIMES_MESSAGE);
    expect(message).toHaveAttribute("role", "alert");
    expect(message.id).not.toBe("");
    for (const input of [form().getByLabelText("오픈"), form().getByLabelText("마감")]) {
      expect(input).toHaveAttribute("aria-invalid", "true");
      expect(describedByIds(input)).toEqual([message.id]);
    }
    expect(applyButton()).toHaveAttribute("aria-describedby", message.id);

    fireEvent.click(applyButton());

    // Not applied, and not turned into a closed day either: the rows are exactly as they were.
    expect(useOperatingHoursStore.getState().serverDays).toEqual(WEEK);
    expect(rowShows("월")).toEqual(["09:00", "22:00", false]);
    expect(rowShows("화")).toEqual(["09:00", "22:00", false]);
  });

  it("shows no message and applies when the two times differ — even by one minute", () => {
    render(<ServerPane />);

    enterTime("09:00", "09:01");
    pickDays("월");

    expect(form().queryByText(EQUAL_TIMES_MESSAGE)).not.toBeInTheDocument();
    expect(form().queryByRole("alert")).not.toBeInTheDocument();
    for (const input of [form().getByLabelText("오픈"), form().getByLabelText("마감")]) {
      expect(input).not.toHaveAttribute("aria-invalid");
      expect(describedByIds(input)).toEqual([]);
    }
    expect(applyButton()).toBeEnabled();
    expect(applyButton()).not.toHaveAttribute("aria-describedby");

    fireEvent.click(applyButton());

    expect(rowShows("월")).toEqual(["09:00", "09:01", false]);
  });

  it("takes the message away, and turns apply on, as soon as one time is changed", () => {
    render(<ServerPane />);

    enterTime("10:00", "10:00");
    pickDays("월");
    expect(form().getByText(EQUAL_TIMES_MESSAGE)).toBeInTheDocument();
    expect(applyButton()).toBeDisabled();

    fireEvent.change(form().getByLabelText("마감"), { target: { value: "10:30" } });

    expect(form().queryByText(EQUAL_TIMES_MESSAGE)).not.toBeInTheDocument();
    expect(applyButton()).toBeEnabled();
    fireEvent.click(applyButton());
    expect(rowShows("월")).toEqual(["10:00", "10:30", false]);
  });

  it("does not take an empty field for 00:00: half a time is still just half a time", () => {
    render(<ServerPane />);

    fireEvent.change(form().getByLabelText("오픈"), { target: { value: "00:00" } });
    pickDays("월");

    expect(form().queryByText(EQUAL_TIMES_MESSAGE)).not.toBeInTheDocument();
    expect(applyButton()).toBeDisabled();

    fireEvent.change(form().getByLabelText("마감"), { target: { value: "00:00" } });
    expect(form().getByText(EQUAL_TIMES_MESSAGE)).toBeInTheDocument();
  });

  it("is the 휴무로 적용 switch that closes days: with it on, equal times are no error and apply closes", () => {
    render(<ServerPane />);

    enterTime("00:00", "00:00");
    pickDays("월");
    expect(applyButton()).toBeDisabled();

    fireEvent.click(form().getByRole("switch", { name: CLOSED_SWITCH }));

    expect(form().queryByText(EQUAL_TIMES_MESSAGE)).not.toBeInTheDocument();
    expect(form().getByLabelText("오픈")).not.toHaveAttribute("aria-invalid");
    expect(applyButton()).toBeEnabled();
    fireEvent.click(applyButton());
    expect(rowShows("월")).toEqual(["09:00", "22:00", true]);

    // Switched off again, the typed 00:00–00:00 is an equal time once more.
    fireEvent.click(form().getByRole("switch", { name: CLOSED_SWITCH }));
    expect(form().getByText(EQUAL_TIMES_MESSAGE)).toBeInTheDocument();
  });

  it("sends and saves nothing while it explains", () => {
    render(<ServerPane />);

    enterTime("00:00", "00:00");
    pickDays("월");
    fireEvent.click(applyButton());

    expect(opsPushToServer).not.toHaveBeenCalled();
    expect(opsSendToDevice).not.toHaveBeenCalled();
    expect(opsSendToDeviceRange).not.toHaveBeenCalled();
  });
});

/**
 * T17-2 — hours are 00:00–23:59 and open before close (`isInvalidDay`, like Rust `validate_days`): a pair that runs
 * past midnight is refused in the form, before it reaches any row, instead of being applied and flagged afterwards.
 */
describe("ApplyToDaysForm — refuses hours that cannot be sent (T17-2)", () => {
  const INVALID_HOURS = koJson.OperatingHours_Error_InvalidHours;
  const EQUAL_TIMES_MESSAGE = "여는 시간과 닫는 시간이 같습니다. 휴무로 지정하려면 '휴무로 적용' 스위치를 사용하십시오.";

  beforeEach(() => {
    useOperatingHoursStore.getState().reset();
    useOperatingHoursStore.setState({ serverDays: WEEK });
    vi.mocked(opsPushToServer).mockClear();
    vi.mocked(opsSendToDevice).mockClear();
    vi.mocked(opsSendToDeviceRange).mockClear();
  });

  it("keeps apply off for an overnight 22:00–02:00, flags both fields, says why, and changes no row", () => {
    render(<ServerPane />);

    enterTime("22:00", "02:00");
    pickDays("월", "화");

    expect(applyButton()).toBeDisabled();
    const message = form().getByText(INVALID_HOURS);
    expect(message).toHaveAttribute("role", "alert");
    expect(message.id).not.toBe("");
    for (const input of [form().getByLabelText("오픈"), form().getByLabelText("마감")]) {
      expect(input).toHaveAttribute("aria-invalid", "true");
      expect(describedByIds(input)).toEqual([message.id]);
    }
    expect(applyButton()).toHaveAttribute("aria-describedby", message.id);

    fireEvent.click(applyButton());

    expect(useOperatingHoursStore.getState().serverDays).toEqual(WEEK);
    expect(rowShows("월")).toEqual(["09:00", "22:00", false]);
    expect(rowShows("화")).toEqual(["09:00", "22:00", false]);
    expect(opsPushToServer).not.toHaveBeenCalled();
    expect(opsSendToDevice).not.toHaveBeenCalled();
    expect(opsSendToDeviceRange).not.toHaveBeenCalled();
  });

  it("refuses 24:00: the field rejects it, apply stays off, and the last good close is not written", () => {
    render(<ServerPane />);

    enterTime("10:00", "20:00");
    pickDays("월");
    expect(applyButton()).toBeEnabled();

    const close = form().getByLabelText("마감");
    fireEvent.change(close, { target: { value: "24:00" } });
    fireEvent.blur(close);

    expect(close).toHaveValue("24:00");
    expect(close).toHaveAttribute("aria-invalid", "true");
    expect(form().getByText(koJson.TimeInput_Invalid)).toBeInTheDocument();
    expect(applyButton()).toBeDisabled();

    fireEvent.click(applyButton());

    expect(useOperatingHoursStore.getState().serverDays).toEqual(WEEK);
    expect(rowShows("월")).toEqual(["09:00", "22:00", false]);
  });

  it("shows only the equal-times message for two equal times, never the range message too", () => {
    render(<ServerPane />);

    enterTime("09:00", "09:00");
    pickDays("월");

    const message = form().getByText(EQUAL_TIMES_MESSAGE);
    expect(form().queryByText(INVALID_HOURS)).not.toBeInTheDocument();
    expect(form().getAllByRole("alert")).toEqual([message]);
    expect(describedByIds(form().getByLabelText("오픈"))).toEqual([message.id]);
    expect(applyButton()).toHaveAttribute("aria-describedby", message.id);
  });

  it("drops the range message with 휴무로 적용 on, and apply closes the picked days", () => {
    render(<ServerPane />);

    enterTime("22:00", "02:00");
    pickDays("토");
    expect(form().getByText(INVALID_HOURS)).toBeInTheDocument();

    fireEvent.click(form().getByRole("switch", { name: CLOSED_SWITCH }));

    expect(form().queryByText(INVALID_HOURS)).not.toBeInTheDocument();
    expect(form().getByLabelText("오픈")).not.toHaveAttribute("aria-invalid");
    expect(applyButton()).toBeEnabled();
    fireEvent.click(applyButton());
    expect(rowShows("토")).toEqual(["10:00", "18:00", true]);
  });

  it("turns apply back on once close is corrected to 23:00, and writes the picked days", () => {
    render(<ServerPane />);

    enterTime("22:00", "02:00");
    pickDays("월", "수");
    expect(applyButton()).toBeDisabled();

    fireEvent.change(form().getByLabelText("마감"), { target: { value: "23:00" } });

    expect(form().queryByText(INVALID_HOURS)).not.toBeInTheDocument();
    expect(form().getByLabelText("마감")).not.toHaveAttribute("aria-invalid");
    expect(applyButton()).toBeEnabled();
    expect(applyButton()).not.toHaveAttribute("aria-describedby");
    fireEvent.click(applyButton());

    expect(rowShows("월")).toEqual(["22:00", "23:00", false]);
    expect(rowShows("수")).toEqual(["22:00", "23:00", false]);
    expect(rowShows("화")).toEqual(["09:00", "22:00", false]);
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

  it("explains two equal times in English too, naming the switch as it is labelled", async () => {
    await act(async () => {
      await i18n.changeLanguage("en");
    });

    render(<ServerPane />);

    const english = within(
      screen.getByRole("group", { name: "Enter the time first, then pick the days to apply it to" }),
    );
    fireEvent.change(english.getByLabelText("Open"), { target: { value: "09:00" } });
    fireEvent.change(english.getByLabelText("Close"), { target: { value: "09:00" } });
    fireEvent.click(english.getByRole("button", { name: "Mon" }));

    expect(
      english.getByText("Open and close times are the same. Use the “Apply as closed” switch to mark a closed day."),
    ).toBeInTheDocument();
    expect(english.getByRole("button", { name: "Apply to selected days" })).toBeDisabled();
  });
});

describe("the equal-times strings", () => {
  it.each([
    ["ko", koJson],
    ["en", enJson],
  ] as const)("exist in %s: the message names the closed switch through {{closed}}, the note under the send buttons is not empty", (_lang, json) => {
    expect(json.OperatingHours_Error_EqualTimes).toContain("{{closed}}");
    expect(json.OperatingHours_Device_SendBlocked_EqualTimes.trim()).not.toBe("");
  });

  /** The two places the manual says it: the apply bullets, and the send section. One line of each, as written. */
  const MANUAL_SAYS: Record<"ko" | "en", string[]> = {
    ko: ["00:00–00:00을 24시간 영업이 아니라 휴무로", "**마감**이 같은 요일이 있어도 두 버튼이 꺼지고"],
    en: [
      "A device reads 00:00–00:00 as closed, not as open 24 hours",
      "The two buttons are also off while a day in the **Server master schedule** has the same",
    ],
  };

  it.each([
    ["ko", koJson],
    ["en", enJson],
  ] as const)("the manual says what stays off while two times are equal, with the labels as the screen has them (%s)", (lang, json) => {
    const { body } = getTopic(lang, "operating-hours")!;

    for (const sentence of MANUAL_SAYS[lang]) {
      expect(body).toContain(sentence);
    }
    for (const key of [
      "OperatingHours_Column_Open",
      "OperatingHours_Column_Close",
      "OperatingHours_Column_Closed",
      "OperatingHours_Apply_Button",
      "OperatingHours_Apply_Closed",
      "OperatingHours_Server_PushButton",
    ] as const) {
      expect(body).toContain(`**${json[key]}**`);
    }
  });
});

/**
 * A load or a save that lands replaces every row, so an apply made while one is in flight would be
 * overwritten without a word (pstack N2). "Apply" stays off for that long and says why — in a line
 * it points at, and as a tooltip — and so do the table's own editors. The form's fields and day
 * chips are its own state, not rows a landing load would replace, so they stay open.
 */
describe("ApplyToDaysForm — held off while a load or a save is replacing the rows", () => {
  const LOADING_REASON = "서버에서 불러오는 중에는 적용할 수 없습니다.";
  const PUSHING_REASON = "서버로 전송하는 중에는 적용할 수 없습니다.";
  const EQUAL_TIMES_MESSAGE = "여는 시간과 닫는 시간이 같습니다. 휴무로 지정하려면 '휴무로 적용' 스위치를 사용하십시오.";
  const DAYS = ["월", "화", "수", "목", "금", "토", "일"];
  const IN_FLIGHT = [
    ["a load", { loadStatus: "loading" }, LOADING_REASON],
    ["a save", { pushing: true }, PUSHING_REASON],
  ] as const;

  /** What a load or a save comes back with: `WEEK`, except that Monday opens at 07:00 and closes at 12:00. */
  const FROM_SERVER: OperatingHoursLoadResultDto = {
    success: true,
    fromCache: false,
    message: "Loaded operating hours from server.",
    code: null,
    schedule: {
      storeId: "store-1",
      storeName: "Store One",
      timezone: "Asia/Seoul",
      modifiedAt: null,
      checksum: 1,
      days: WEEK.map((day) => ({
        dayOfWeek: day.dayKey,
        openMinutes: day.isClosed ? 0 : day.dayKey === "MON" ? 420 : day.openMinutes,
        closeMinutes: day.isClosed ? 0 : day.dayKey === "MON" ? 720 : day.closeMinutes,
      })),
    },
  };

  /** A day's row in the table: its two time fields and its 휴무 switch. */
  function rowControls(day: string) {
    const label = screen.getAllByText(day).find((element) => element.closest("button") === null)!;
    const row = label.parentElement!;
    return {
      fields: Array.from(row.querySelectorAll<HTMLInputElement>('input[placeholder="HH:MM"]')),
      closedSwitch: within(row).getByRole("switch"),
    };
  }

  beforeEach(() => {
    useOperatingHoursStore.getState().reset();
    useOperatingHoursStore.setState({ serverDays: WEEK });
    vi.mocked(opsLoadFromServer).mockReset();
    vi.mocked(opsPushToServer).mockReset();
  });

  afterEach(async () => {
    await act(async () => {
      await i18n.changeLanguage("ko");
    });
  });

  it.each(IN_FLIGHT)("while %s is in flight, apply is off even with a time and a day, and says why", (_what, patch, reason) => {
    render(<ServerPane />);
    enterTime("11:00", "19:00");
    pickDays("월", "화");
    expect(applyButton()).toBeEnabled();

    act(() => {
      useOperatingHoursStore.setState(patch);
    });

    expect(applyButton()).toBeDisabled();
    const line = screen.getByText(reason);
    expect(line.id).not.toBe("");
    expect(applyButton()).toHaveAttribute("aria-describedby", line.id);
    expect(applyButton()).toHaveAccessibleDescription(reason);
    // On a wrapper: a disabled button takes no pointer events, so a title on it would never show.
    expect(applyButton().closest("[title]")).toHaveAttribute("title", reason);

    fireEvent.click(applyButton());

    expect(useOperatingHoursStore.getState().serverDays).toEqual(WEEK);
    expect(rowShows("월")).toEqual(["09:00", "22:00", false]);
  });

  it("is on when the rows are free: no reason line, no description, no tooltip", () => {
    render(<ServerPane />);
    enterTime("11:00", "19:00");
    pickDays("월");

    expect(applyButton()).toBeEnabled();
    expect(screen.queryByText(LOADING_REASON)).not.toBeInTheDocument();
    expect(screen.queryByText(PUSHING_REASON)).not.toBeInTheDocument();
    expect(applyButton()).not.toHaveAttribute("aria-describedby");
    expect(applyButton().closest("[title]")).toBeNull();

    fireEvent.click(applyButton());
    expect(rowShows("월")).toEqual(["11:00", "19:00", false]);
  });

  it("leaves the form's own fields and day chips open meanwhile, so the next apply can be prepared", () => {
    useOperatingHoursStore.setState({ loadStatus: "loading" });
    render(<ServerPane />);

    enterTime("11:00", "19:00");
    pickDays("월");
    fireEvent.click(form().getByRole("switch", { name: CLOSED_SWITCH }));

    expect(form().getByRole("switch", { name: CLOSED_SWITCH })).toHaveAttribute("aria-checked", "true");
    expect(form().getByRole("button", { name: "월" })).toHaveAttribute("aria-pressed", "true");
    expect(form().getByRole("button", { name: "월" })).toBeEnabled();
    expect(form().getByLabelText("오픈")).toHaveValue("11:00");
    expect(applyButton()).toBeDisabled();
  });

  it("holds apply off through the whole load, then applies for good: the typed time and the picked day survived, the rows are the server's", async () => {
    const answer = deferred<OperatingHoursLoadResultDto>();
    vi.mocked(opsLoadFromServer).mockReturnValue(answer.promise);
    render(<ServerPane />);
    enterTime("11:00", "19:00");
    pickDays("월");

    act(() => {
      void useOperatingHoursStore.getState().loadFromServer();
    });
    expect(applyButton()).toBeDisabled();
    expect(screen.getByText(LOADING_REASON)).toBeInTheDocument();

    await act(async () => {
      answer.resolve(FROM_SERVER);
    });

    // The load replaced the rows — Monday is the server's 07:00–12:00 — and lifted the hold.
    expect(rowShows("월")).toEqual(["07:00", "12:00", false]);
    expect(screen.queryByText(LOADING_REASON)).not.toBeInTheDocument();
    expect(applyButton()).toBeEnabled();
    expect(form().getByLabelText("오픈")).toHaveValue("11:00");
    expect(form().getByRole("button", { name: "월" })).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(applyButton());

    expect(rowShows("월")).toEqual(["11:00", "19:00", false]);
    expect(useOperatingHoursStore.getState().serverDays[0]).toEqual({
      dayKey: "MON",
      openMinutes: 660,
      closeMinutes: 1140,
      isClosed: false,
    });
  });

  it("holds apply off through a save too, and what is applied afterwards sits on the rows the save returned", async () => {
    const answer = deferred<OperatingHoursLoadResultDto>();
    vi.mocked(opsPushToServer).mockReturnValue(answer.promise);
    render(<ServerPane />);
    enterTime("11:00", "19:00");
    pickDays("화");

    act(() => {
      void useOperatingHoursStore.getState().pushToServer();
    });
    expect(opsPushToServer).toHaveBeenCalledTimes(1);
    expect(applyButton()).toBeDisabled();
    expect(screen.getByText(PUSHING_REASON)).toBeInTheDocument();

    await act(async () => {
      answer.resolve(FROM_SERVER);
    });

    expect(screen.queryByText(PUSHING_REASON)).not.toBeInTheDocument();
    expect(applyButton()).toBeEnabled();
    expect(rowShows("월")).toEqual(["07:00", "12:00", false]);

    fireEvent.click(applyButton());

    expect(rowShows("화")).toEqual(["11:00", "19:00", false]);
  });

  it("gives one reason when a load and a save overlap: the load's", () => {
    useOperatingHoursStore.setState({ loadStatus: "loading", pushing: true });

    render(<ServerPane />);

    expect(screen.getByText(LOADING_REASON)).toBeInTheDocument();
    expect(screen.queryByText(PUSHING_REASON)).not.toBeInTheDocument();
  });

  it("puts the busy reason ahead of the equal-times message on apply, keeps flagging the fields, and gives the message back afterwards", () => {
    render(<ServerPane />);
    enterTime("09:00", "09:00");
    pickDays("월");
    const message = form().getByText(EQUAL_TIMES_MESSAGE);
    expect(applyButton()).toHaveAttribute("aria-describedby", message.id);

    act(() => {
      useOperatingHoursStore.setState({ loadStatus: "loading" });
    });

    expect(applyButton()).toBeDisabled();
    expect(applyButton()).toHaveAttribute("aria-describedby", screen.getByText(LOADING_REASON).id);
    expect(form().getByText(EQUAL_TIMES_MESSAGE)).toBe(message);
    for (const input of [form().getByLabelText("오픈"), form().getByLabelText("마감")]) {
      expect(input).toHaveAttribute("aria-invalid", "true");
      expect(describedByIds(input)).toEqual([message.id]);
    }

    act(() => {
      useOperatingHoursStore.setState({ loadStatus: "loaded" });
    });

    expect(screen.queryByText(LOADING_REASON)).not.toBeInTheDocument();
    expect(applyButton()).toBeDisabled(); // two equal times are still not a time
    expect(applyButton()).toHaveAttribute("aria-describedby", message.id);
  });

  it.each(IN_FLIGHT)("while %s is in flight, every row's time fields and 휴무 switch are off and tied to the same line", (_what, patch, reason) => {
    useOperatingHoursStore.setState(patch);
    render(<ServerPane />);

    const line = screen.getByText(reason);
    for (const day of DAYS) {
      const { fields, closedSwitch } = rowControls(day);
      expect(fields).toHaveLength(2);
      for (const control of [...fields, closedSwitch]) {
        expect(control).toBeDisabled();
        expect(describedByIds(control)).toEqual([line.id]);
      }
    }

    fireEvent.click(rowControls("월").closedSwitch);

    expect(useOperatingHoursStore.getState().serverDays).toEqual(WEEK);
  });

  it("gives the rows back when the round trip ends — a closed day keeps its time fields off behind its switch", () => {
    useOperatingHoursStore.setState({ loadStatus: "loading" });
    render(<ServerPane />);

    act(() => {
      useOperatingHoursStore.setState({ loadStatus: "loaded" });
    });

    expect(screen.queryByText(LOADING_REASON)).not.toBeInTheDocument();
    for (const day of DAYS) {
      const { fields, closedSwitch } = rowControls(day);
      for (const field of fields) {
        expect(field).toHaveProperty("disabled", day === "일");
        expect(describedByIds(field)).toEqual([]);
      }
      expect(closedSwitch).toBeEnabled();
      expect(closedSwitch).not.toHaveAttribute("aria-describedby");
    }

    fireEvent.click(rowControls("월").closedSwitch);

    expect(rowShows("월")).toEqual(["09:00", "22:00", true]);
  });

  it("says it in English too, on the line and on the tooltip", async () => {
    await act(async () => {
      await i18n.changeLanguage("en");
    });
    useOperatingHoursStore.setState({ loadStatus: "loading" });

    render(<ServerPane />);

    const english = within(
      screen.getByRole("group", { name: "Enter the time first, then pick the days to apply it to" }),
    );
    const apply = () => english.getByRole("button", { name: "Apply to selected days" });
    expect(screen.getByText("Can't apply while loading from the server.")).toBeInTheDocument();
    expect(apply()).toBeDisabled();
    expect(apply().closest("[title]")).toHaveAttribute("title", "Can't apply while loading from the server.");

    act(() => {
      useOperatingHoursStore.setState({ loadStatus: "loaded", pushing: true });
    });

    expect(screen.getByText("Can't apply while sending to the server.")).toBeInTheDocument();
    expect(apply()).toBeDisabled();
    expect(apply().closest("[title]")).toHaveAttribute("title", "Can't apply while sending to the server.");
  });
});

describe("the apply-lock strings", () => {
  it.each([
    ["ko", koJson],
    ["en", enJson],
  ] as const)("exist in %s, one per cause", (_lang, json) => {
    const loading = json.OperatingHours_Server_EditLocked_Loading;
    const pushing = json.OperatingHours_Server_EditLocked_Pushing;

    expect(loading.trim()).not.toBe("");
    expect(pushing.trim()).not.toBe("");
    expect(loading).not.toBe(pushing);
  });

  /** The manual's apply bullet, as written: when "apply" is off for a load or a save, and what else goes off with it. */
  const MANUAL_SAYS: Record<"ko" | "en", string[]> = {
    ko: ["서버에서 불러오는 중이거나 **서버로 전송**하는 중에는 눌리지 않고", "표의 **오픈** · **마감** · **휴무** 칸도 같은 동안 꺼집니다"],
    en: [
      "It does not work while loading from the server or while **Push to server** is running",
      "the **Open**, **Close** and **Closed** cells of the table are off for the same",
    ],
  };

  it.each(["ko", "en"] as const)("the manual says apply and the table's cells are off during a load or a save (%s)", (lang) => {
    const { body } = getTopic(lang, "operating-hours")!;

    for (const sentence of MANUAL_SAYS[lang]) {
      expect(body).toContain(sentence);
    }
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

/**
 * sched-audit S9 — at w-28 (112px) WebView2 cut a 12-hour value to "오후 03:5". The fields are 24-hour "HH:MM" text
 * now (q10-c7-1), so the longest value is five tabular digits: w-20 (80px) holds it with the padding to spare.
 */
describe("ApplyToDaysForm — time fields wide enough for an HH:MM value (sched-audit S9)", () => {
  beforeEach(() => {
    useOperatingHoursStore.getState().reset();
    useOperatingHoursStore.setState({ serverDays: WEEK });
  });

  it("gives both time fields the w-20 width", () => {
    render(<ServerPane />);

    for (const label of ["오픈", "마감"]) {
      const field = form().getByLabelText(label);
      expect(field).toHaveClass("w-20", "tabular-nums");
      expect(field).toHaveAttribute("maxLength", "5");
    }
  });
});

/**
 * Spec R4 (N7/N8) — the form sits above the table under a "여러 요일 한 번에" toggle (open unless
 * folded, the choice kept in `acc:opsBulkOpen`; folding hides it without dropping a half-entered
 * time), quick picks replace the picked days, and a row's menu starts the form from that row's time.
 */
describe("ApplyToDaysForm — the panel above the table, quick picks, a row's time (spec R4)", () => {
  const BULK_TOGGLE = "여러 요일 한 번에";
  const DAYS = ["월", "화", "수", "목", "금", "토", "일"];

  beforeEach(() => {
    useOperatingHoursStore.getState().reset();
    useOperatingHoursStore.setState({ serverDays: WEEK });
  });

  function toggle() {
    return screen.getByRole("button", { name: BULK_TOGGLE });
  }

  function quickPick(name: string) {
    return within(form().getByRole("group", { name: "빠른 선택" })).getByRole("button", { name });
  }

  function pickedDays(): string[] {
    return within(form().getByRole("group", { name: "적용할 요일" }))
      .getAllByRole("button")
      .filter((chip) => chip.getAttribute("aria-pressed") === "true")
      .map((chip) => chip.textContent ?? "");
  }

  function useRowFor(day: string) {
    fireEvent.click(screen.getByRole("button", { name: `${day} 메뉴` }));
    fireEvent.click(screen.getByRole("menuitem", { name: "이 시간으로 여러 요일 설정" }));
  }

  it("is open by default, above the table, and its toggle names the panel it controls", () => {
    render(<ServerPane />);

    expect(toggle()).toHaveAttribute("aria-expanded", "true");
    const panel = document.getElementById(toggle().getAttribute("aria-controls")!)!;
    expect(panel).toContainElement(screen.getByRole("group", { name: FORM_TITLE }));
    // Above the table: the form's fields come before Monday's in the document.
    const mondayOpen = screen.getByLabelText("월 오픈");
    expect(form().getByLabelText("오픈").compareDocumentPosition(mondayOpen) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("folds and opens again, and remembers the choice across visits", () => {
    const { unmount } = render(<ServerPane />);

    fireEvent.click(toggle());
    expect(toggle()).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("group", { name: FORM_TITLE })).not.toBeInTheDocument();
    expect(localStorage.getItem(OPS_BULK_OPEN_KEY)).toBe("0");

    unmount();
    render(<ServerPane />);
    expect(toggle()).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(toggle());
    expect(toggle()).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("group", { name: FORM_TITLE })).toBeInTheDocument();
    expect(localStorage.getItem(OPS_BULK_OPEN_KEY)).toBe("1");
  });

  it("keeps a half-entered time and the picked days while folded (hidden, not unmounted)", () => {
    render(<ServerPane />);

    enterTime("11:00", "19:00");
    pickDays("화");
    fireEvent.click(toggle());
    fireEvent.click(toggle());

    expect(form().getByLabelText("오픈")).toHaveValue("11:00");
    expect(form().getByLabelText("마감")).toHaveValue("19:00");
    expect(pickedDays()).toEqual(["화"]);
  });

  it("replaces the picked days with each quick pick, and marks the pick that matches them", () => {
    render(<ServerPane />);

    pickDays("일");
    fireEvent.click(quickPick("평일"));
    expect(pickedDays()).toEqual(["월", "화", "수", "목", "금"]);
    expect(quickPick("평일")).toHaveAttribute("aria-pressed", "true");
    expect(quickPick("주말")).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(quickPick("주말"));
    expect(pickedDays()).toEqual(["토", "일"]);
    expect(quickPick("주말")).toHaveAttribute("aria-pressed", "true");
    expect(quickPick("평일")).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(quickPick("매일"));
    expect(pickedDays()).toEqual(DAYS);
    expect(quickPick("매일")).toHaveAttribute("aria-pressed", "true");

    // A chip changed by hand: the set no longer matches any pick.
    pickDays("수");
    expect(quickPick("매일")).toHaveAttribute("aria-pressed", "false");
    // The day group still holds exactly the seven chips.
    expect(within(form().getByRole("group", { name: "적용할 요일" })).getAllByRole("button")).toHaveLength(7);
  });

  it("only picks days: nothing changes until apply, which writes to the picked set", () => {
    render(<ServerPane />);

    enterTime("11:00", "19:00");
    fireEvent.click(quickPick("주말"));
    expect(useOperatingHoursStore.getState().serverDays).toEqual(WEEK);

    fireEvent.click(applyButton());
    expect(rowShows("토")).toEqual(["11:00", "19:00", false]);
    expect(rowShows("일")).toEqual(["11:00", "19:00", false]);
    expect(rowShows("금")).toEqual(["09:00", "22:00", false]);
  });

  it("lets the quick picks pick while a load holds the rows still; only apply is off", () => {
    useOperatingHoursStore.setState({ loadStatus: "loading" });
    render(<ServerPane />);

    enterTime("11:00", "19:00");
    fireEvent.click(quickPick("평일"));

    expect(pickedDays()).toEqual(["월", "화", "수", "목", "금"]);
    expect(applyButton()).toBeDisabled();
  });

  it("starts the form from a row's time: fields filled, days cleared, focus on the first day chip", () => {
    render(<ServerPane />);

    pickDays("수");
    useRowFor("토");

    expect(form().getByLabelText("오픈")).toHaveValue("10:00");
    expect(form().getByLabelText("마감")).toHaveValue("18:00");
    expect(form().getByRole("switch", { name: CLOSED_SWITCH })).toHaveAttribute("aria-checked", "false");
    expect(pickedDays()).toEqual([]);
    expect(form().getByRole("button", { name: "월" })).toHaveFocus();
    // Filling the form changes no row.
    expect(useOperatingHoursStore.getState().serverDays).toEqual(WEEK);

    fireEvent.click(quickPick("평일"));
    fireEvent.click(applyButton());
    expect(rowShows("월")).toEqual(["10:00", "18:00", false]);
    expect(rowShows("금")).toEqual(["10:00", "18:00", false]);
  });

  it("carries a closed day as 휴무로 적용, and opens a folded panel to do it", () => {
    render(<ServerPane />);
    fireEvent.click(toggle());

    useRowFor("일");

    expect(toggle()).toHaveAttribute("aria-expanded", "true");
    expect(form().getByRole("switch", { name: CLOSED_SWITCH })).toHaveAttribute("aria-checked", "true");
    expect(form().getByRole("button", { name: "월" })).toHaveFocus();

    // A second row fills it again (a new fill each time, even over the same values).
    fireEvent.change(form().getByLabelText("오픈"), { target: { value: "" } });
    useRowFor("월");
    expect(form().getByRole("switch", { name: CLOSED_SWITCH })).toHaveAttribute("aria-checked", "false");
    expect(form().getByLabelText("오픈")).toHaveValue("09:00");
    expect(form().getByLabelText("마감")).toHaveValue("22:00");
  });

  it("offers a row's time even while a save holds the rows still", () => {
    useOperatingHoursStore.setState({ pushing: true });
    render(<ServerPane />);

    fireEvent.click(screen.getByRole("button", { name: "토 메뉴" }));
    expect(screen.getByRole("menuitem", { name: "이 시간으로 여러 요일 설정" })).toBeEnabled();
    expect(screen.getByRole("menuitem", { name: "이 요일 되돌리기" })).toBeDisabled();
  });

  it("names the toggle, the quick picks and the row item in English too", async () => {
    await act(async () => {
      await i18n.changeLanguage("en");
    });
    try {
      render(<ServerPane />);
      expect(screen.getByRole("button", { name: "Set several days at once" })).toHaveAttribute("aria-expanded", "true");
      const quick = within(screen.getByRole("group", { name: "Quick pick" }));
      expect(quick.getAllByRole("button").map((button) => button.textContent)).toEqual(["Weekdays", "Weekend", "Every day"]);
      fireEvent.click(screen.getByRole("button", { name: "Mon options" }));
      expect(screen.getByRole("menuitem", { name: "Use these hours for other days" })).toBeInTheDocument();
    } finally {
      await act(async () => {
        await i18n.changeLanguage("ko");
      });
    }
  });
});

/** q10-c8-4 — text that is not a time gets its own message right under the form's field, not only a disabled button. */
describe("ApplyToDaysForm — per-field message for text that is not a time (q10-c8-4)", () => {
  beforeEach(() => {
    useOperatingHoursStore.getState().reset();
    useOperatingHoursStore.setState({ serverDays: WEEK.map((day) => ({ ...day })) });
  });

  it("shows the HH:MM message under the field, linked by aria-describedby, and clears it once the text is a time", () => {
    render(<ServerPane />);
    pickDays("월");
    const open = form().getByLabelText("오픈");
    fireEvent.change(form().getByLabelText("마감"), { target: { value: "18:00" } });

    fireEvent.change(open, { target: { value: "2500" } });
    fireEvent.blur(open);

    const message = form().getByText("HH:MM 형식(00:00–23:59)으로 입력해 주십시오");
    expect(describedByIds(open)).toEqual([message.id]);
    expect(open.closest("div")!.parentElement).toContainElement(message);
    expect(describedByIds(form().getByLabelText("마감"))).toEqual([]);
    expect(applyButton()).toBeDisabled();

    fireEvent.change(open, { target: { value: "10:00" } });

    expect(form().queryByText(koJson.TimeInput_Invalid)).not.toBeInTheDocument();
    expect(describedByIds(open)).toEqual([]);
    expect(applyButton()).toBeEnabled();
  });

  it("drops the message while the form applies 휴무, which needs no time", () => {
    render(<ServerPane />);
    const open = form().getByLabelText("오픈");
    fireEvent.change(open, { target: { value: "2500" } });
    fireEvent.blur(open);
    expect(form().getByText(koJson.TimeInput_Invalid)).toBeInTheDocument();

    fireEvent.click(form().getByRole("switch", { name: CLOSED_SWITCH }));

    expect(form().queryByText(koJson.TimeInput_Invalid)).not.toBeInTheDocument();
  });
});
