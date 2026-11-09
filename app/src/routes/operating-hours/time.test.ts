import { describe, expect, it } from "vitest";
import { clockTimeText } from "./time";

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
