import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { DashboardLockButton, LOCK_ATTENTION_MS } from "./DashboardLockButton";
import { announce } from "@/shell/announcer";
import { useDashboardLockStore } from "@/stores/dashboardLockStore";

vi.mock("@/shell/announcer", () => ({ announce: vi.fn() }));

const NAME = "카드 조작 잠금 해제";
const UNLOCKED = "카드 조작 잠금을 해제했습니다. 60초 후 다시 잠깁니다.";
const RELOCKED = "카드 조작을 다시 잠갔습니다.";
const toggle = () => screen.getByRole("button", { name: NAME });
const advance = (ms: number) => act(() => vi.advanceTimersByTime(ms));

describe("DashboardLockButton", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(announce).mockClear();
    useDashboardLockStore.setState(useDashboardLockStore.getInitialState(), true);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("locked: closed padlock, not pressed, tooltip says how long it unlocks for; mounting is silent", () => {
    render(<DashboardLockButton />);

    expect(toggle()).toHaveAttribute("aria-pressed", "false");
    expect(toggle().querySelector(".lucide-lock")).not.toBeNull();
    expect(toggle().title).toContain("60초");
    expect(toggle()).toHaveTextContent(/^잠금 해제$/);
    expect(announce).not.toHaveBeenCalled();
  });

  it("pressing it unlocks: open padlock, hidden countdown, same name, one announcement", () => {
    render(<DashboardLockButton />);

    fireEvent.click(toggle());

    expect(toggle()).toHaveAttribute("aria-pressed", "true");
    expect(toggle().querySelector(".lucide-lock-open")).not.toBeNull();
    expect(screen.getByText(/60초/)).toHaveAttribute("aria-hidden", "true");
    expect(vi.mocked(announce).mock.calls).toEqual([[UNLOCKED]]);
  });

  it("counts down, relocks itself after 60 s, and announces only the transitions", () => {
    render(<DashboardLockButton />);
    fireEvent.click(toggle());

    advance(59_000);
    expect(toggle()).toHaveTextContent("잠금 해제· 1초");
    expect(toggle().title).toContain("1초 후");

    advance(1_000);
    expect(toggle()).toHaveAttribute("aria-pressed", "false");
    expect(toggle()).toHaveTextContent(/^잠금 해제$/);
    expect(vi.mocked(announce).mock.calls).toEqual([[UNLOCKED], [RELOCKED]]);
  });

  it("pressing it again locks at once", () => {
    render(<DashboardLockButton />);
    fireEvent.click(toggle());
    fireEvent.click(toggle());

    expect(useDashboardLockStore.getState().locked).toBe(true);
    expect(toggle()).toHaveAttribute("aria-pressed", "false");
  });

  it("pulses for a locked-button press, then stops; an old request does not pulse on mount", () => {
    useDashboardLockStore.getState().requestAttention();
    render(<DashboardLockButton />);
    expect(toggle()).not.toHaveClass("dashboard-lock-attention");

    act(() => useDashboardLockStore.getState().requestAttention());
    expect(toggle()).toHaveClass("dashboard-lock-attention");

    advance(LOCK_ATTENTION_MS);
    expect(toggle()).not.toHaveClass("dashboard-lock-attention");
  });

  it("unmounting relocks, announces it once and leaves no timer behind", () => {
    const { unmount } = render(<DashboardLockButton />);
    fireEvent.click(toggle());
    act(() => useDashboardLockStore.getState().requestAttention());

    unmount();

    expect(useDashboardLockStore.getState().locked).toBe(true);
    expect(vi.mocked(announce).mock.calls).toEqual([[UNLOCKED], [RELOCKED]]);
    expect(vi.getTimerCount()).toBe(0);
  });
});
