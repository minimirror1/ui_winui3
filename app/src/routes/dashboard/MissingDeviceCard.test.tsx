import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { MissingDeviceCard } from "./MissingDeviceCard";
import { initialRetryState, type RetryState } from "@/lib/missingDevicesRetry";
import type { SavedDeviceDto } from "@/ipc/SavedDeviceDto";

const saved: SavedDeviceDto = { id: 7, name: "Left Arm", note: "2F 쇼윈도" };

function retry(overrides: Partial<RetryState>): RetryState {
  return { ...initialRetryState, ...overrides };
}

describe("MissingDeviceCard", () => {
  it("renders the saved name, padded id, 저장 목록 badge and the note", () => {
    render(<MissingDeviceCard saved={saved} retry={retry({})} />);

    expect(screen.getByText("Left Arm")).toBeInTheDocument();
    expect(screen.getByText("07")).toBeInTheDocument();
    expect(screen.getByTestId("device-source-badge")).toHaveTextContent("저장 목록");
    expect(screen.getByText("2F 쇼윈도")).toBeInTheDocument();
    expect(screen.getByText("응답 없음")).toBeInTheDocument();
  });

  it("has no data-device-card attribute so Space play/pause ignores it", () => {
    render(<MissingDeviceCard saved={saved} retry={retry({})} />);

    const card = screen.getByTestId("missing-device-card");
    expect(card).not.toHaveAttribute("data-device-card");
  });

  it("shows the waiting retry line with attempt/max/seconds when this id is still being retried", () => {
    const now = Date.now();
    render(
      <MissingDeviceCard
        saved={saved}
        retry={retry({
          phase: "waiting",
          missingIds: [7],
          attempt: 1,
          nextAttemptAt: now + 10_000,
        })}
      />,
    );

    expect(screen.getByText(/재시도 1\/3/)).toBeInTheDocument();
    expect(screen.getByText(/10초 후/)).toBeInTheDocument();
  });

  it("shows the pinging retry line", () => {
    render(
      <MissingDeviceCard
        saved={saved}
        retry={retry({ phase: "pinging", missingIds: [7], attempt: 2 })}
      />,
    );

    expect(screen.getByText(/조회 중/)).toBeInTheDocument();
  });

  it("shows the exhausted retry line once retries are done and this id is still missing", () => {
    render(
      <MissingDeviceCard
        saved={saved}
        retry={retry({ phase: "done", outcome: "exhausted", missingIds: [7], attempt: 3 })}
      />,
    );

    expect(screen.getByText(/재시도 종료/)).toBeInTheDocument();
  });

  it("shows no retry line when this id is not in missingIds", () => {
    render(
      <MissingDeviceCard
        saved={saved}
        retry={retry({ phase: "waiting", missingIds: [99], attempt: 1 })}
      />,
    );

    expect(screen.queryByText(/재시도/)).not.toBeInTheDocument();
  });
});
