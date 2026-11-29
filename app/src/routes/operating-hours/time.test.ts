import { describe, expect, it } from "vitest";
import { clockTimeText, minutesToTimeInputValue, modifiedAtText } from "./time";

describe("clockTimeText", () => {
  it("is HH:mm:ss in the viewer's local time, zero-padded", () => {
    expect(clockTimeText(new Date(2026, 10, 9, 4, 5, 6).getTime())).toBe("04:05:06");
    expect(clockTimeText(new Date(2026, 10, 9, 14, 3, 7).getTime())).toBe("14:03:07");
  });

  it("covers the day's edges and drops the milliseconds", () => {
    expect(clockTimeText(new Date(2026, 10, 9, 0, 0, 0).getTime())).toBe("00:00:00");
    expect(clockTimeText(new Date(2026, 10, 9, 23, 59, 59, 999).getTime())).toBe("23:59:59");
  });
});

describe("minutesToTimeInputValue", () => {
  it("is 24-hour HH:mm in every language — the server field's value and the device row's text alike", () => {
    expect(minutesToTimeInputValue(540)).toBe("09:00");
    expect(minutesToTimeInputValue(1320)).toBe("22:00");
    expect(minutesToTimeInputValue(9 * 60 + 5)).toBe("09:05");
  });

  it("covers midnight and noon, and wraps minutes outside one day", () => {
    expect(minutesToTimeInputValue(0)).toBe("00:00");
    expect(minutesToTimeInputValue(720)).toBe("12:00");
    expect(minutesToTimeInputValue(1440 + 540)).toBe("09:00");
    expect(minutesToTimeInputValue(-60)).toBe("23:00");
  });
});

/** ICU may put a narrow no-break space before AM/PM; the tests read any space as one. */
const spaces = (text: string) => text.replace(/\s/g, " ");

describe("modifiedAtText", () => {
  const ISO = "2026-02-25T01:49:43.727Z";

  it("shows the instant in the store's zone, not as the raw ISO text", () => {
    expect(modifiedAtText(ISO, "ko", "Asia/Seoul")).toBe("2026. 2. 25. 오전 10:49");
    expect(spaces(modifiedAtText(ISO, "en", "Asia/Seoul"))).toBe("Feb 25, 2026, 10:49 AM");
  });

  it("follows the zone: the same instant is still the 24th in New York", () => {
    expect(spaces(modifiedAtText(ISO, "en", "America/New_York"))).toBe("Feb 24, 2026, 8:49 PM");
  });

  it("uses the viewer's zone when the store has none", () => {
    const viewer = new Intl.DateTimeFormat("ko", { dateStyle: "medium", timeStyle: "short" }).format(new Date(ISO));
    expect(modifiedAtText(ISO, "ko", null)).toBe(viewer);
    expect(modifiedAtText(ISO, "ko", "")).toBe(viewer);
  });

  it("uses the viewer's zone when the store's zone is not one the runtime knows", () => {
    const viewer = new Intl.DateTimeFormat("ko", { dateStyle: "medium", timeStyle: "short" }).format(new Date(ISO));
    expect(modifiedAtText(ISO, "ko", "Mars/Olympus_Mons")).toBe(viewer);
  });

  it("shows a timestamp that does not parse as it came", () => {
    expect(modifiedAtText("yesterday-ish", "ko", "Asia/Seoul")).toBe("yesterday-ish");
  });
});
