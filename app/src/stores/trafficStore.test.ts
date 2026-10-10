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

  it("decays RX back to idle after 180ms without affecting TX's own window", () => {
    useTrafficStore.getState().pulseSerial("rx");
    vi.advanceTimersByTime(100);
    useTrafficStore.getState().pulseSerial("tx");

    expect(useTrafficStore.getState().serialRxActive).toBe(true);
    expect(useTrafficStore.getState().serialTxActive).toBe(true);

    vi.advanceTimersByTime(81);

    expect(useTrafficStore.getState().serialRxActive).toBe(false);
    expect(useTrafficStore.getState().serialTxActive).toBe(true);
  });
});
