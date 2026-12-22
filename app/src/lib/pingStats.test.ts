import { describe, expect, it } from "vitest";
import { pingSuccessRate } from "./pingStats";

describe("pingSuccessRate", () => {
  it("is null before the first PING, never NaN", () => {
    expect(pingSuccessRate(0, 0)).toBeNull();
  });

  it("is a whole 100 only when every PING was answered", () => {
    expect(pingSuccessRate(1250, 1250)).toBe("100");
    expect(pingSuccessRate(9999, 10000)).toBe("99.9");
  });

  it("keeps one decimal otherwise", () => {
    expect(pingSuccessRate(197, 200)).toBe("98.5");
    expect(pingSuccessRate(1, 2)).toBe("50.0");
    expect(pingSuccessRate(0, 3)).toBe("0.0");
  });
});
