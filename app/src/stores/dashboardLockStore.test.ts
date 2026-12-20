import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DASHBOARD_UNLOCK_SECONDS, isDashboardLocked, useDashboardLockStore } from "./dashboardLockStore";

const initialState = useDashboardLockStore.getInitialState();
const state = () => useDashboardLockStore.getState();

describe("dashboardLockStore", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: 1_000_000 });
    useDashboardLockStore.setState(initialState, true);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("starts locked with no window", () => {
    expect(initialState).toMatchObject({
      locked: true,
      unlockDeadlineMs: null,
      secondsRemaining: 0,
      attentionSeq: 0,
    });
  });

  it("unlock() opens a 60 s window", () => {
    state().unlock();

    expect(DASHBOARD_UNLOCK_SECONDS).toBe(60);
    expect(state()).toMatchObject({ locked: false, unlockDeadlineMs: 1_060_000, secondsRemaining: 60 });
  });

  it("tick() counts down from the deadline and locks once it is reached", () => {
    state().unlock();

    vi.setSystemTime(1_030_000);
    state().tick();
    expect(state()).toMatchObject({ locked: false, secondsRemaining: 30 });

    vi.setSystemTime(1_059_999);
    state().tick();
    expect(state()).toMatchObject({ locked: false, secondsRemaining: 1 });

    vi.setSystemTime(1_060_000);
    state().tick();
    expect(state()).toMatchObject({ locked: true, unlockDeadlineMs: null, secondsRemaining: 0 });
  });

  it("touch() refills the window while unlocked and does nothing while locked", () => {
    state().touch();
    expect(state()).toMatchObject({ locked: true, unlockDeadlineMs: null, secondsRemaining: 0 });

    state().unlock();
    vi.setSystemTime(1_040_000);
    state().tick();
    state().touch();
    expect(state()).toMatchObject({ locked: false, unlockDeadlineMs: 1_100_000, secondsRemaining: 60 });
  });

  it("lock() is idempotent and requestAttention() counts up", () => {
    state().unlock();
    state().lock();
    const once = { ...state() };
    state().lock();
    expect(state()).toEqual(once);

    state().requestAttention();
    state().requestAttention();
    expect(state().attentionSeq).toBe(2);
    expect(state().locked).toBe(true);
  });

  it("isDashboardLocked() settles an expired window without waiting for a tick", () => {
    state().unlock();
    expect(isDashboardLocked()).toBe(false);

    vi.setSystemTime(1_060_000);
    expect(isDashboardLocked()).toBe(true);
    expect(state().locked).toBe(true);
  });
});
