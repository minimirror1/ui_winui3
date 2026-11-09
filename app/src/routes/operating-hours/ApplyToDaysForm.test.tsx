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

/**
 * 00:00–00:00 is how the wire says "closed" — there is no closed flag — and an equal non-zero pair
 * has no meaning of its own. So the form does not take two equal times as a time: apply stays off,
 * a message points at the "휴무로 적용" switch, and nothing closes the days on the operator's behalf.
 */
describe("ApplyToDaysForm — two equal times are not a time", () => {
  const EQUAL_TIMES_MESSAGE = "여는 시간과 닫는 시간이 같습니다. 휴무로 지정하려면 '휴무로 적용' 스위치를 사용하세요.";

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
      expect(input).toHaveAttribute("aria-describedby", message.id);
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
      expect(input).not.toHaveAttribute("aria-describedby");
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

  it("leaves a day that opens after it closes alone — what the firmware makes of overnight is not known", () => {
    render(<ServerPane />);

    enterTime("22:00", "02:00");
    pickDays("월");

    expect(form().queryByText(EQUAL_TIMES_MESSAGE)).not.toBeInTheDocument();
    expect(applyButton()).toBeEnabled();
    fireEvent.click(applyButton());
    expect(rowShows("월")).toEqual(["22:00", "02:00", false]);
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
      english.getByText("Open and close times are the same. Use the 'Apply as closed' switch to mark a closed day."),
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
      "The two buttons are also off while a day in the **Server Master Schedule** has the same",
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
