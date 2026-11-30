import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TRANSIENT_SUCCESS_MS, useTransientSuccess } from "./useTransientSuccess";

describe("lib — useTransientSuccess", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("does not flash for a value already there on mount", () => {
    const { result } = renderHook(() => useTransientSuccess(123));
    expect(result.current).toBe(false);
  });

  it("is true for 1.2 s after a new value, then false", () => {
    const { result, rerender } = renderHook(({ signal }) => useTransientSuccess(signal), {
      initialProps: { signal: null as number | null },
    });
    rerender({ signal: 1 });
    expect(result.current).toBe(true);
    act(() => vi.advanceTimersByTime(TRANSIENT_SUCCESS_MS - 1));
    expect(result.current).toBe(true);
    act(() => vi.advanceTimersByTime(1));
    expect(result.current).toBe(false);
  });

  it("restarts the window on the next success and clears at once when the signal goes null", () => {
    const { result, rerender } = renderHook(({ signal }) => useTransientSuccess(signal), {
      initialProps: { signal: null as number | null },
    });
    rerender({ signal: 1 });
    act(() => vi.advanceTimersByTime(1000));
    rerender({ signal: 2 });
    act(() => vi.advanceTimersByTime(1000));
    expect(result.current).toBe(true);
    rerender({ signal: null });
    expect(result.current).toBe(false);
  });
});
