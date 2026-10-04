import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { listen } from "@tauri-apps/api/event";
import { AutosyncCountdownBadge } from "./AutosyncCountdownBadge";

vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

const listenMock = vi.mocked(listen);
const unlistenSpy = vi.fn();

type EventHandler = (event: { payload: { secondsRemaining: number } }) => void;

describe("operating-hours — AutosyncCountdownBadge", () => {
  let handler: EventHandler | undefined;

  beforeEach(() => {
    handler = undefined;
    unlistenSpy.mockReset();
    listenMock.mockReset().mockImplementation((_event, callback) => {
      handler = callback as EventHandler;
      return Promise.resolve(unlistenSpy);
    });
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("renders nothing until the backend emits a countdown — no fabricated ticking", async () => {
    render(<AutosyncCountdownBadge />);
    await act(async () => {
      await Promise.resolve();
    });

    expect(listenMock).toHaveBeenCalledWith("ops://autosync-countdown", expect.any(Function));
    expect(screen.queryByText(/초$/)).not.toBeInTheDocument();
  });

  it("counts down once an event arrives, and stops at 0", async () => {
    render(<AutosyncCountdownBadge />);
    await act(async () => {
      await Promise.resolve();
    });

    act(() => {
      handler?.({ payload: { secondsRemaining: 3 } });
    });
    expect(
      screen.getByText(/자동 동기화까지 3초/).querySelector("svg.lucide-refresh-ccw"),
    ).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(
      screen.getByText(/자동 동기화까지 2초/).querySelector("svg.lucide-refresh-ccw"),
    ).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(
      screen.getByText(/자동 동기화까지 0초/).querySelector("svg.lucide-refresh-ccw"),
    ).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(
      screen.getByText(/자동 동기화까지 0초/).querySelector("svg.lucide-refresh-ccw"),
    ).toBeInTheDocument();
  });

  it("cleans up its listener and timer on unmount, leaking nothing", async () => {
    const { unmount } = render(<AutosyncCountdownBadge />);
    await act(async () => {
      await Promise.resolve();
    });

    act(() => {
      handler?.({ payload: { secondsRemaining: 10 } });
    });
    expect(
      screen.getByText(/자동 동기화까지 10초/).querySelector("svg.lucide-refresh-ccw"),
    ).toBeInTheDocument();

    unmount();
    await act(async () => {
      await Promise.resolve();
    });

    expect(unlistenSpy).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("paints the armed badge with the ops device tokens, not the muted shadcn pill", async () => {
    render(<AutosyncCountdownBadge />);
    await act(async () => {
      await Promise.resolve();
    });

    act(() => {
      handler?.({ payload: { secondsRemaining: 5 } });
    });

    const badge = screen.getByText(/자동 동기화까지 5초/);
    expect(badge.className).toContain("ops-autosync-badge-bg");
    expect(badge.className).toContain("ops-device-accent");
    expect(badge.className).toContain("ops-device-panel-border");
    expect(badge.className).not.toContain("muted-foreground");
  });

  it("shows the lucide RefreshCcw icon leading the countdown text", async () => {
    render(<AutosyncCountdownBadge />);
    await act(async () => {
      await Promise.resolve();
    });

    act(() => {
      handler?.({ payload: { secondsRemaining: 7 } });
    });

    expect(
      screen.getByText(/자동 동기화까지 7초/).querySelector("svg.lucide-refresh-ccw"),
    ).toBeInTheDocument();
  });
});
