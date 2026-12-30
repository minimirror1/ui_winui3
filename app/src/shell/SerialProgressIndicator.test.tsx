import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { listen } from "@tauri-apps/api/event";
import {
  MOTION_TRANSFER_FINISHED_EVENT,
  MOTION_TRANSFER_PROGRESS_EVENT,
  SERIAL_TRANSFER_PROGRESS_EVENT,
} from "@/ipc/events";
import type { SerialTransferProgressPayload } from "@/ipc/SerialTransferProgressPayload";
import { useMotionTransferStore, type ActiveMotionTransfer } from "@/stores/motionTransferStore";
import { DONE_SHOWN_MS, FAILED_SHOWN_MS, SHOW_AFTER_MS, useSerialProgressStore } from "@/stores/serialProgressStore";
import { SidebarTrafficIndicators } from "./SidebarTrafficIndicators";
import { useSerialProgressEvents } from "./useSerialProgressEvents";

vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

const handlers = new Map<string, (event: { payload: unknown }) => void>();
const onNavigate = vi.fn();

function emit(name: string, payload: unknown) {
  act(() => handlers.get(name)?.({ payload }));
}

function exchange(payload: Partial<SerialTransferProgressPayload> = {}) {
  emit(SERIAL_TRANSFER_PROGRESS_EVENT, {
    id: 1,
    deviceId: 3,
    command: "GET_FILE",
    direction: "rx",
    done: 1,
    total: 48,
    outcome: null,
    ...payload,
  });
}

function phonePush(transferredBytes: number) {
  emit(MOTION_TRANSFER_PROGRESS_EVENT, {
    deviceId: 5,
    path: "Motion/dance.bin",
    transferredBytes,
    resumedFromBytes: 0,
    totalBytes: 8_192,
    retries: 0,
  });
}

function advance(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

function transfer(over: Partial<ActiveMotionTransfer> = {}): ActiveMotionTransfer {
  const sample = { bytes: 0, atMs: 1 };
  return {
    deviceId: 4,
    direction: "push",
    name: "clip.bin",
    startedAt: 1,
    start: sample,
    latest: sample,
    totalBytes: 8_192,
    retries: 0,
    ...over,
  };
}

function Harness() {
  useSerialProgressEvents();
  return <SidebarTrafficIndicators onNavigate={onNavigate} />;
}

const rows = () => screen.queryAllByTestId("serial-progress-row");

describe("shell — SerialProgressIndicator", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(listen).mockImplementation(async (name, handler) => {
      handlers.set(name, handler as (event: { payload: unknown }) => void);
      return () => handlers.delete(name);
    });
    render(<Harness />);
  });
  afterEach(() => {
    act(() => {
      useMotionTransferStore.getState().reset();
      useSerialProgressStore.getState().reset();
    });
    onNavigate.mockClear();
    handlers.clear();
    vi.useRealTimers();
  });

  it("adds nothing to the serial and server rows while no long exchange runs", () => {
    expect(rows()).toHaveLength(0);
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
    expect(screen.getAllByRole("button")).toHaveLength(2);
  });

  it("shows what is moving, for which device, how far, with a bar", () => {
    exchange();
    expect(rows()).toHaveLength(0);
    advance(SHOW_AFTER_MS);
    exchange({ done: 12 });

    const row = within(rows()[0]);
    const button = row.getByRole("button", { name: "파일 읽기 중 25%" });
    expect(button).toHaveAttribute("title", "장치 3 · 12/48 패킷 — 진단 › 시리얼 모니터 열기");
    expect(row.getByText("장치 3")).toBeInTheDocument();
    expect(row.getByText("12/48 패킷")).toBeInTheDocument();
    const bar = row.getByRole("progressbar", { name: "파일 읽기 중 · 장치 3" });
    expect(bar).toHaveAttribute("aria-valuenow", "25");
    expect(bar).toHaveAttribute("aria-valuemin", "0");
    expect(bar).toHaveAttribute("aria-valuemax", "100");
    // A button hides the roles of what is inside it.
    expect(button).not.toContainElement(bar);

    fireEvent.click(button);
    expect(onNavigate).toHaveBeenCalledWith("/diagnostics/serial");
  });

  it("ends on done, then leaves the block as it was", () => {
    exchange({ command: "SAVE_FILE", direction: "tx" });
    advance(SHOW_AFTER_MS);
    exchange({ command: "SAVE_FILE", direction: "tx", done: 48, outcome: "ok" });
    expect(screen.getByRole("button", { name: "파일 저장 완료" })).toBeInTheDocument();
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "100");
    advance(DONE_SHOWN_MS);
    expect(rows()).toHaveLength(0);
    expect(screen.getAllByRole("button")).toHaveLength(2);
  });

  it("stops the bar where a failed exchange stopped", () => {
    exchange();
    advance(SHOW_AFTER_MS);
    exchange({ done: 24, outcome: "failed" });
    expect(screen.getByRole("button", { name: "파일 읽기 실패" })).toBeInTheDocument();
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "50");
    advance(FAILED_SHOWN_MS);
    expect(rows()).toHaveLength(0);
  });

  it("follows this PC's motion transfer and says how it ended", () => {
    act(() => useMotionTransferStore.setState({ active: transfer() }));
    act(() => useMotionTransferStore.setState({ active: transfer({ latest: { bytes: 2_048, atMs: 2 } }) }));
    fireEvent.click(screen.getByRole("button", { name: "모션 전송 중 25%" }));
    expect(onNavigate).toHaveBeenCalledWith("/devices/4?tab=motion-files");
    expect(screen.getByText("2.0 KB / 8.0 KB")).toBeInTheDocument();

    // Its own events change nothing here: the store has them already.
    phonePush(4_096);
    expect(rows()).toHaveLength(1);
    expect(screen.getByRole("button", { name: "모션 전송 중 25%" })).toBeInTheDocument();

    act(() =>
      useMotionTransferStore.setState({
        active: null,
        lastFinished: { direction: "push", name: "clip.bin", outcome: "cancelled" },
      }),
    );
    expect(screen.getByRole("button", { name: "모션 전송 취소됨" })).toBeInTheDocument();
    advance(DONE_SHOWN_MS);
    expect(rows()).toHaveLength(0);
  });

  it("has no value for a pull whose size is not known", () => {
    act(() => useMotionTransferStore.setState({ active: transfer({ direction: "pull", totalBytes: 0 }) }));
    const bar = screen.getByRole("progressbar", { name: "모션 수신 중 · 장치 4" });
    expect(bar).not.toHaveAttribute("aria-valuenow");
    expect(screen.getByRole("button", { name: "모션 수신 중" })).toBeInTheDocument();
  });

  it("shows a push a phone started, to its end", () => {
    phonePush(0);
    phonePush(4_096);
    expect(screen.getByRole("button", { name: "모션 전송 중 50%" })).toHaveAttribute(
      "title",
      "'dance.bin' — 이 장치의 모션 파일 탭 열기",
    );
    emit(MOTION_TRANSFER_FINISHED_EVENT, { deviceId: 5, path: "Motion/dance.bin", outcome: "failed" });
    expect(screen.getByRole("button", { name: "모션 전송 실패" })).toBeInTheDocument();

    phonePush(0);
    emit(MOTION_TRANSFER_FINISHED_EVENT, { deviceId: 5, path: "Motion/dance.bin", outcome: "needsChoice" });
    expect(rows()).toHaveLength(0);
  });

  it("lists a motion transfer and an exchange as two rows", () => {
    phonePush(4_096);
    exchange();
    advance(SHOW_AFTER_MS);
    expect(rows()).toHaveLength(2);
    expect(screen.getAllByRole("progressbar")).toHaveLength(2);
  });
});
