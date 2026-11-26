import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useTrafficStore } from "./trafficStore";

const IDLE_STATE = {
  serialRxActive: false,
  serialTxActive: false,
  serverOnline: false,
  serverUplinkActive: false,
  serverDownlinkActive: false,
};

describe("trafficStore — pulseSerial", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useTrafficStore.setState(IDLE_STATE);
  });

  afterEach(() => {
    useTrafficStore.setState(IDLE_STATE);
    vi.useRealTimers();
  });

  it("does not light the TX flag when only RX is pulsed", () => {
    useTrafficStore.getState().pulseSerial("rx");

    expect(useTrafficStore.getState().serialRxActive).toBe(true);
    expect(useTrafficStore.getState().serialTxActive).toBe(false);
  });

  it("decays RX back to idle after 300ms without affecting TX's own window", () => {
    useTrafficStore.getState().pulseSerial("rx");
    vi.advanceTimersByTime(100);
    useTrafficStore.getState().pulseSerial("tx");

    expect(useTrafficStore.getState().serialRxActive).toBe(true);
    expect(useTrafficStore.getState().serialTxActive).toBe(true);

    vi.advanceTimersByTime(199);
    expect(useTrafficStore.getState().serialRxActive).toBe(true);

    vi.advanceTimersByTime(1);
    expect(useTrafficStore.getState().serialRxActive).toBe(false);
    expect(useTrafficStore.getState().serialTxActive).toBe(true);

    vi.advanceTimersByTime(100);
    expect(useTrafficStore.getState().serialTxActive).toBe(false);
  });

  it("restarts the serial window on each new entry", () => {
    useTrafficStore.getState().pulseSerial("tx");
    vi.advanceTimersByTime(250);
    useTrafficStore.getState().pulseSerial("tx");
    vi.advanceTimersByTime(250);

    expect(useTrafficStore.getState().serialTxActive).toBe(true);

    vi.advanceTimersByTime(50);
    expect(useTrafficStore.getState().serialTxActive).toBe(false);
  });
});

describe("trafficStore — applyServerStatus", () => {
  const status = (isUplinkActive: boolean, isDownlinkActive: boolean, isServerOnline = true) => ({
    isServerOnline,
    isUplinkActive,
    isDownlinkActive,
  });

  beforeEach(() => {
    vi.useFakeTimers();
    useTrafficStore.setState(IDLE_STATE);
  });

  afterEach(() => {
    useTrafficStore.setState(IDLE_STATE);
    vi.useRealTimers();
  });

  it("turns uplink and downlink off ~300ms after the last event with no further event", () => {
    useTrafficStore.getState().applyServerStatus(status(true, true));

    expect(useTrafficStore.getState().serverUplinkActive).toBe(true);
    expect(useTrafficStore.getState().serverDownlinkActive).toBe(true);

    vi.advanceTimersByTime(299);
    expect(useTrafficStore.getState().serverUplinkActive).toBe(true);
    expect(useTrafficStore.getState().serverDownlinkActive).toBe(true);

    vi.advanceTimersByTime(1);
    expect(useTrafficStore.getState().serverUplinkActive).toBe(false);
    expect(useTrafficStore.getState().serverDownlinkActive).toBe(false);
    // Online is Rust's 5-minute window — never decayed locally.
    expect(useTrafficStore.getState().serverOnline).toBe(true);
  });

  it("extends the window when a new active event arrives", () => {
    useTrafficStore.getState().applyServerStatus(status(true, false));
    vi.advanceTimersByTime(200);
    useTrafficStore.getState().applyServerStatus(status(true, true));
    vi.advanceTimersByTime(200);

    expect(useTrafficStore.getState().serverUplinkActive).toBe(true);
    expect(useTrafficStore.getState().serverDownlinkActive).toBe(true);

    vi.advanceTimersByTime(100);
    expect(useTrafficStore.getState().serverUplinkActive).toBe(false);
    expect(useTrafficStore.getState().serverDownlinkActive).toBe(false);
  });

  it("clears immediately on a false flag and the cancelled timer does not fire later", () => {
    useTrafficStore.getState().applyServerStatus(status(true, true));
    useTrafficStore.getState().applyServerStatus(status(false, false, false));

    expect(useTrafficStore.getState()).toMatchObject({
      serverOnline: false,
      serverUplinkActive: false,
      serverDownlinkActive: false,
    });

    // A later re-activation must not be cut short by the first event's (cancelled) timer.
    vi.advanceTimersByTime(100);
    useTrafficStore.getState().applyServerStatus(status(true, false));
    vi.advanceTimersByTime(250);
    expect(useTrafficStore.getState().serverUplinkActive).toBe(true);
  });
});
