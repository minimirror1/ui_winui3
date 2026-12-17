import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import type { MergeSummary } from "@/lib/deviceMerge";
import { DeviceSourceSummary } from "./DeviceSourceSummary";

function summary(partial: Partial<MergeSummary>): MergeSummary {
  return { savedCount: 5, scannedCount: 5, bothCount: 5, missingIds: [], extraIds: [], outOfRangeIds: [], ...partial };
}

describe("DeviceSourceSummary", () => {
  it("says in plain words how many saved devices answered, with the raw counts only in the title", () => {
    render(<DeviceSourceSummary summary={summary({ scannedCount: 4, bothCount: 4, missingIds: [5] })} />);

    const line = screen.getByText("저장된 장치 5대 중 4대가 응답했습니다");
    expect(line).toHaveAttribute("title", "저장 5 · 검색 4 · 일치 4 · 누락 1 · 추가 0");
    expect(line.textContent).not.toMatch(/누락|추가|일치/);
  });

  it("adds the newly found count when the scan found unsaved devices", () => {
    render(
      <DeviceSourceSummary summary={summary({ scannedCount: 6, bothCount: 4, missingIds: [5], extraIds: [7, 8] })} />,
    );

    expect(screen.getByText("저장된 장치 5대 중 4대가 응답했습니다 · 새로 찾은 장치 2대")).toBeInTheDocument();
  });

  it("says all saved devices answered when only new devices differ", () => {
    render(<DeviceSourceSummary summary={summary({ scannedCount: 6, extraIds: [7] })} />);

    expect(screen.getByText("저장된 장치 5대 모두 응답했습니다 · 새로 찾은 장치 1대")).toBeInTheDocument();
  });

  it("drops the saved half when the saved list is empty", () => {
    render(<DeviceSourceSummary summary={summary({ savedCount: 0, scannedCount: 2, bothCount: 0, extraIds: [1, 2] })} />);

    expect(screen.getByText("새로 찾은 장치 2대")).toBeInTheDocument();
  });

  it("renders nothing when every saved device answered and nothing new was found", () => {
    const { container } = render(<DeviceSourceSummary summary={summary({})} />);

    expect(container).toBeEmptyDOMElement();
  });
});
