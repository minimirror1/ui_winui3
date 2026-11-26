import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ActivityDot } from "./ActivityDot";

function renderDot(active: boolean) {
  render(<ActivityDot testId="dot" title="TX" active={active} activeColor="var(--traffic-tx-active)" label="TX" />);
  return screen.getByTestId("dot");
}

describe("ActivityDot", () => {
  it("turns on instantly at full colour and opacity", () => {
    const dot = renderDot(true);

    expect(dot.style.backgroundColor).toBe("var(--traffic-tx-active)");
    expect(dot.style.opacity).toBe("1");
    expect(dot.style.transition).toBe("none");
  });

  it("fades colour, opacity and glow together when going idle", () => {
    const dot = renderDot(false);

    expect(dot.style.backgroundColor).toBe("var(--traffic-idle)");
    expect(dot.style.opacity).toBe("0.45");
    for (const property of ["background-color", "opacity", "box-shadow"]) {
      expect(dot.style.transition).toContain(`${property} 350ms`);
    }
  });
});
