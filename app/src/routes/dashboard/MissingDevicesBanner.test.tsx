import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MissingDevicesBanner } from "./MissingDevicesBanner";
import { initialRetryState, type RetryState } from "@/lib/missingDevicesRetry";
import type { MergeSummary } from "@/lib/deviceMerge";

function summary(overrides: Partial<MergeSummary> = {}): MergeSummary {
  return {
    savedCount: 1,
    scannedCount: 0,
    bothCount: 0,
    missingIds: [7],
    extraIds: [],
    outOfRangeIds: [],
    ...overrides,
  };
}

function retry(
  overrides: Partial<RetryState> & { retryNow?: () => void },
): RetryState & { retryNow?: () => void } {
  return { ...initialRetryState, ...overrides };
}

describe("MissingDevicesBanner", () => {
  it("renders the missing count and padded ids", () => {
    render(<MissingDevicesBanner summary={summary({ missingIds: [1, 7] })} retry={retry({})} />);

    expect(screen.getByRole("status")).toHaveTextContent("2대가 검색되지 않았습니다");
    expect(screen.getByRole("status")).toHaveTextContent("01, 07");
  });

  it("shows the waiting retry state", () => {
    render(
      <MissingDevicesBanner
        summary={summary({})}
        retry={retry({ phase: "waiting", attempt: 1, nextAttemptAt: Date.now() + 10_000 })}
      />,
    );

    expect(screen.getByText(/재시도 1\/3/)).toBeInTheDocument();
  });

  it("shows the pinging retry state", () => {
    render(
      <MissingDevicesBanner
        summary={summary({})}
        retry={retry({ phase: "pinging", attempt: 2 })}
      />,
    );

    expect(screen.getByText(/조회 중/)).toBeInTheDocument();
  });

  it("shows the exhausted retry state", () => {
    render(
      <MissingDevicesBanner
        summary={summary({})}
        retry={retry({ phase: "done", outcome: "exhausted", missingIds: [7], attempt: 3 })}
      />,
    );

    expect(screen.getByText(/재시도 종료/)).toBeInTheDocument();
  });

  it("renders the out-of-range line when outOfRangeIds is non-empty", () => {
    render(
      <MissingDevicesBanner
        summary={summary({ outOfRangeIds: [20] })}
        retry={retry({})}
      />,
    );

    expect(screen.getByText(/검색 범위 밖 ID: 20/)).toBeInTheDocument();
  });

  it("calls retryNow when 지금 재검색 is clicked while waiting", () => {
    const retryNow = vi.fn();
    render(
      <MissingDevicesBanner
        summary={summary({})}
        retry={retry({ phase: "waiting", attempt: 1, nextAttemptAt: Date.now() + 10_000, retryNow })}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "지금 재검색" }));

    expect(retryNow).toHaveBeenCalledTimes(1);
  });

  it("disables 지금 재검색 while pinging and hides it once done", () => {
    const { rerender } = render(
      <MissingDevicesBanner summary={summary({})} retry={retry({ phase: "pinging", attempt: 2 })} />,
    );
    expect(screen.getByRole("button", { name: "지금 재검색" })).toBeDisabled();

    rerender(
      <MissingDevicesBanner
        summary={summary({})}
        retry={retry({ phase: "done", outcome: "exhausted", missingIds: [7], attempt: 3 })}
      />,
    );
    expect(screen.queryByRole("button", { name: "지금 재검색" })).not.toBeInTheDocument();
  });
});
