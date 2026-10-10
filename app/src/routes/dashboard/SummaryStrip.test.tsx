import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { SummaryStrip } from "./SummaryStrip";
import type { DeviceSummary } from "@/lib/deviceSummary";

function summary(overrides: Partial<DeviceSummary>): DeviceSummary {
  return { total: 0, playing: 0, paused: 0, stopped: 0, noResponse: 0, error: 0, powerOff: 0, ...overrides };
}

describe("SummaryStrip", () => {
  it("renders 재생/정지/응답 없음/오류/전원 OFF counts, omitting 일시정지 when it is 0", () => {
    render(
      <SummaryStrip
        summary={summary({ playing: 2, stopped: 1, noResponse: 1, error: 0, powerOff: 3 })}
      />,
    );

    expect(screen.getByText("재생 2")).toBeInTheDocument();
    expect(screen.getByText("정지 1")).toBeInTheDocument();
    expect(screen.getByText("응답 없음 1")).toBeInTheDocument();
    expect(screen.getByText("오류 0")).toBeInTheDocument();
    expect(screen.getByText("전원 OFF 3")).toBeInTheDocument();
    expect(screen.queryByText(/일시정지/)).not.toBeInTheDocument();
  });

  it("shows 일시정지 once paused is above 0", () => {
    render(<SummaryStrip summary={summary({ paused: 2 })} />);

    expect(screen.getByText("일시정지 2")).toBeInTheDocument();
  });

  it("marks 응답 없음 and 오류 with the critical class once they are above 0, and not at 0", () => {
    const { rerender } = render(<SummaryStrip summary={summary({ noResponse: 0, error: 0 })} />);

    expect(screen.getByText("응답 없음 0").className).not.toContain("text-[var(--conn-critical)]");
    expect(screen.getByText("오류 0").className).not.toContain("text-[var(--conn-critical)]");

    rerender(<SummaryStrip summary={summary({ noResponse: 2, error: 1 })} />);

    expect(screen.getByText("응답 없음 2").className).toContain("text-[var(--conn-critical)]");
    expect(screen.getByText("오류 1").className).toContain("text-[var(--conn-critical)]");
  });
});
