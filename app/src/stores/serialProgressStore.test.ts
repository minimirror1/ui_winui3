import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SerialTransferProgressPayload } from "@/ipc/SerialTransferProgressPayload";
import {
  DONE_SHOWN_MS,
  FAILED_SHOWN_MS,
  progressPercent,
  SHOW_AFTER_MS,
  useSerialProgressStore,
  type RunningTransfer,
} from "./serialProgressStore";

function event(payload: Partial<SerialTransferProgressPayload> = {}) {
  useSerialProgressStore.getState().applyExchange({
    id: 1,
    deviceId: 3,
    command: "GET_FILE",
    direction: "rx",
    done: 1,
    total: 40,
    outcome: null,
    ...payload,
  });
}

const exchange = () => useSerialProgressStore.getState().exchange;
const motion = () => useSerialProgressStore.getState().motion;

const push: RunningTransfer = {
  id: 9,
  operation: "MotionSend",
  direction: "tx",
  deviceId: 4,
  fileName: "clip.bin",
  unit: "bytes",
  done: 0,
  total: 8_192,
};

describe("serialProgressStore", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    useSerialProgressStore.getState().reset();
    vi.useRealTimers();
  });

  it("never shows an exchange that is over before SHOW_AFTER_MS, nor how it ended", () => {
    event();
    vi.advanceTimersByTime(SHOW_AFTER_MS - 1);
    event({ done: 40 });
    expect(exchange()?.visible).toBe(false);
    event({ done: 40, outcome: "ok" });
    expect(exchange()).toBeNull();
    vi.advanceTimersByTime(SHOW_AFTER_MS);
    expect(exchange()).toBeNull();
  });

  it("shows a longer one with the latest counts, however many events came while it waited", () => {
    event();
    vi.advanceTimersByTime(SHOW_AFTER_MS / 2);
    event({ done: 12 });
    vi.advanceTimersByTime(SHOW_AFTER_MS / 2);
    expect(exchange()).toMatchObject({ visible: true, done: 12, total: 40, operation: "FileRead", deviceId: 3 });
  });

  it("says a finished one is done, then goes", () => {
    event();
    vi.advanceTimersByTime(SHOW_AFTER_MS);
    event({ done: 40, outcome: "ok" });
    expect(exchange()).toMatchObject({ outcome: "ok", visible: true });
    vi.advanceTimersByTime(DONE_SHOWN_MS - 1);
    expect(exchange()).not.toBeNull();
    vi.advanceTimersByTime(1);
    expect(exchange()).toBeNull();
  });

  it("keeps a failure longer", () => {
    event();
    vi.advanceTimersByTime(SHOW_AFTER_MS);
    event({ done: 7, outcome: "failed" });
    vi.advanceTimersByTime(FAILED_SHOWN_MS - 1);
    expect(exchange()).toMatchObject({ outcome: "failed", done: 7 });
    vi.advanceTimersByTime(1);
    expect(exchange()).toBeNull();
  });

  it("hands the row over at once when the next exchange follows, and the old end does not remove it", () => {
    event({ id: 1, command: "SAVE_FILE", direction: "tx" });
    vi.advanceTimersByTime(SHOW_AFTER_MS);
    event({ id: 1, command: "SAVE_FILE", direction: "tx", done: 40, outcome: "ok" });
    vi.advanceTimersByTime(100);
    event({ id: 2, command: "VERIFY_FILE", direction: "tx" });
    expect(exchange()).toMatchObject({ id: 2, operation: "FileVerify", outcome: null, visible: true });
    vi.advanceTimersByTime(DONE_SHOWN_MS + FAILED_SHOWN_MS);
    expect(exchange()).toMatchObject({ id: 2, outcome: null });
  });

  it("ignores the end of an exchange that is not on screen", () => {
    event({ id: 2 });
    event({ id: 1, outcome: "failed" });
    expect(exchange()).toMatchObject({ id: 2, outcome: null });
  });

  it("names a command it has no word for by its direction", () => {
    event({ command: "SOMETHING_NEW", direction: "tx" });
    expect(exchange()?.operation).toBe("Send");
    event({ command: "SOMETHING_NEW", direction: "rx" });
    expect(exchange()?.operation).toBe("Receive");
  });

  it("shows a motion transfer at once, next to an exchange", () => {
    useSerialProgressStore.getState().showMotion(push);
    event();
    vi.advanceTimersByTime(SHOW_AFTER_MS);
    expect(motion()?.visible).toBe(true);
    expect(exchange()?.visible).toBe(true);

    useSerialProgressStore.getState().endMotion("cancelled");
    expect(motion()?.outcome).toBe("cancelled");
    vi.advanceTimersByTime(DONE_SHOWN_MS);
    expect(motion()).toBeNull();
    expect(exchange()).toMatchObject({ outcome: null, visible: true });
  });

  it("drops a motion transfer that ended without an outcome, and ends each only once", () => {
    const { showMotion, endMotion } = useSerialProgressStore.getState();
    showMotion(push);
    endMotion(null);
    expect(motion()).toBeNull();

    showMotion(push);
    endMotion("failed");
    endMotion("ok");
    expect(motion()?.outcome).toBe("failed");
  });
});

describe("progressPercent", () => {
  const running = { ...push, outcome: null, visible: true };

  it("is the share of the bytes or packets moved", () => {
    expect(progressPercent({ ...running, done: 2_048 })).toBe(25);
    expect(progressPercent({ ...running, unit: "packets", done: 12, total: 48 })).toBe(25);
  });

  it("keeps an exchange below 100 until the device has answered", () => {
    const sent = { ...running, unit: "packets" as const, done: 48, total: 48 };
    expect(progressPercent(sent)).toBe(99);
    expect(progressPercent({ ...sent, outcome: "ok" })).toBe(100);
  });

  it("is unknown without a total, but only while it runs", () => {
    expect(progressPercent({ ...running, total: null })).toBeNull();
    expect(progressPercent({ ...running, total: 0 })).toBeNull();
    expect(progressPercent({ ...running, total: null, outcome: "failed" })).toBe(0);
    expect(progressPercent({ ...running, total: null, outcome: "ok" })).toBe(100);
  });
});
