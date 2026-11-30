import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { ROUTER_FUTURE } from "@/routerFuture";
import { MissingDeviceCard } from "./MissingDeviceCard";
import { initialRetryState, type RetryState } from "@/lib/missingDevicesRetry";
import type { SavedDeviceDto } from "@/ipc/SavedDeviceDto";

const saved: SavedDeviceDto = { id: 7, name: "Left Arm", note: "2F 쇼윈도" };

function retry(overrides: Partial<RetryState>): RetryState {
  return { ...initialRetryState, ...overrides };
}

function renderCard(retryState: RetryState) {
  return render(
    <MemoryRouter future={ROUTER_FUTURE}>
      <MissingDeviceCard saved={saved} retry={retryState} />
    </MemoryRouter>,
  );
}

describe("MissingDeviceCard", () => {
  it("renders the saved name, padded id, link to the device detail route, and the note", () => {
    renderCard(retry({}));

    expect(screen.getByText("Left Arm")).toBeInTheDocument();
    expect(screen.getByText("07")).toBeInTheDocument();
    expect(screen.getByRole("link")).toHaveAttribute("href", "/devices/7");
    expect(screen.getByText("2F 쇼윈도")).toBeInTheDocument();
    expect(screen.getByText("응답 없음")).toBeInTheDocument();
  });

  it("renders 장치 3 for a saved placeholder name 'Device 3', but keeps a custom name verbatim", () => {
    renderCard(retry({}));
    expect(screen.getByText("Left Arm")).toBeInTheDocument();

    render(
      <MemoryRouter future={ROUTER_FUTURE}>
        <MissingDeviceCard saved={{ id: 3, name: "Device 3", note: null }} retry={retry({})} />
      </MemoryRouter>,
    );

    expect(screen.getByText("장치 3")).toBeInTheDocument();
    expect(screen.queryByText("Device 3")).not.toBeInTheDocument();
  });

  it("has no data-device-card attribute so Space play/pause ignores it", () => {
    renderCard(retry({}));

    const card = screen.getByTestId("missing-device-card");
    expect(card).not.toHaveAttribute("data-device-card");
  });

  it("is de-emphasized by a dashed border, offline icon and muted status word, not by opacity", () => {
    renderCard(retry({}));

    const card = screen.getByTestId("missing-device-card");
    const status = screen.getByText("응답 없음");
    expect(card.className).toContain("border-dashed");
    expect(status.className).toContain("text-muted-foreground");
    expect(status.querySelector(".lucide-wifi-off")).not.toBeNull();
    for (const el of [card, ...card.querySelectorAll("*")]) {
      expect(el.getAttribute("class") ?? "").not.toMatch(/(^|\s)opacity-/);
    }
  });

  it("shows the waiting retry line with attempt/max/seconds when this id is still being retried", () => {
    const now = Date.now();
    renderCard(
      retry({
        phase: "waiting",
        missingIds: [7],
        attempt: 1,
        nextAttemptAt: now + 10_000,
      }),
    );

    expect(screen.getByText(/재시도 1\/3/)).toBeInTheDocument();
    expect(screen.getByText(/10초 후/)).toBeInTheDocument();
  });

  it("shows the pinging retry line", () => {
    renderCard(retry({ phase: "pinging", missingIds: [7], attempt: 2 }));

    expect(screen.getByText(/조회 중/)).toBeInTheDocument();
  });

  it("shows the exhausted retry line once retries are done and this id is still missing", () => {
    renderCard(retry({ phase: "done", outcome: "exhausted", missingIds: [7], attempt: 3 }));

    expect(screen.getByText(/재시도 종료/)).toBeInTheDocument();
  });

  it("shows no retry line when this id is not in missingIds", () => {
    renderCard(retry({ phase: "waiting", missingIds: [99], attempt: 1 }));

    expect(screen.queryByText(/재시도/)).not.toBeInTheDocument();
  });
});
