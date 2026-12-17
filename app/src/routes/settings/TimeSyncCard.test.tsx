import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { getTimeSyncStatus, timeSyncNow } from "@/ipc/settings";
import { useHelpStore } from "@/stores/helpStore";
import { TimeSyncCard } from "./TimeSyncCard";

vi.mock("@/ipc/settings", () => ({
  getTimeSyncStatus: vi.fn(),
  timeSyncNow: vi.fn(),
}));

const getTimeSyncStatusMock = vi.mocked(getTimeSyncStatus);
const timeSyncNowMock = vi.mocked(timeSyncNow);

const NEVER_SYNCED = {
  isSynchronized: false,
  syncedServer: null,
  lastSyncUtc: null,
  correctionSeconds: 0,
  lastError: null,
};

describe("Settings — TimeSyncCard", () => {
  beforeEach(() => {
    getTimeSyncStatusMock.mockReset().mockResolvedValue(NEVER_SYNCED);
    timeSyncNowMock.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("a failed sync's 오류 해결 보기 opens the time-sync item; never-synced has no link (T-16)", async () => {
    useHelpStore.setState({ topicId: null, anchor: null, requestId: 0 });
    const { unmount } = render(<TimeSyncCard timeZoneId="Asia/Seoul" />);
    await screen.findByText("아직 동기화되지 않음");
    expect(screen.queryByRole("button", { name: "오류 해결 보기" })).toBeNull();
    unmount();

    getTimeSyncStatusMock.mockResolvedValue({ ...NEVER_SYNCED, lastError: "os error 11" });
    render(<TimeSyncCard timeZoneId="Asia/Seoul" />);
    fireEvent.click(await screen.findByRole("button", { name: "오류 해결 보기" }));

    expect(useHelpStore.getState()).toMatchObject({ topicId: "troubleshooting", anchor: "시간-동기화-실패-오류" });
  });

  it("shows the PC-clock source and never-synced detail before any sync", async () => {
    render(<TimeSyncCard timeZoneId="Asia/Seoul" />);

    expect(await screen.findByText("PC 시계 (동기화 안 됨)")).toBeInTheDocument();
    expect(screen.getByText("아직 동기화되지 않음")).toBeInTheDocument();
  });

  it("ticks the current-time line every second and stops after unmount", async () => {
    vi.useFakeTimers();
    try {
      const { unmount } = render(<TimeSyncCard timeZoneId="Asia/Seoul" />);
      await act(async () => {
        await Promise.resolve();
      });

      const firstRender = screen.getByText(/\d{4}-\d{2}-\d{2}/).textContent;
      await act(async () => {
        vi.advanceTimersByTime(1000);
      });
      const secondRender = screen.getByText(/\d{4}-\d{2}-\d{2}/).textContent;
      expect(secondRender).not.toBe(firstRender);

      // Unmounting clears the ticker (`useEffect` cleanup) — advancing further must not throw
      // from a `setState` call on an unmounted component.
      unmount();
      expect(() => vi.advanceTimersByTime(5000)).not.toThrow();
    } finally {
      vi.useRealTimers();
    }
  });

  it("sync now shows the synced server, the 24-hour last-sync time in the zone and signed correction", async () => {
    timeSyncNowMock.mockResolvedValue({
      isSynchronized: true,
      syncedServer: "time.windows.com",
      lastSyncUtc: "2026-01-01T01:15:10.000Z",
      correctionSeconds: 10,
      lastError: null,
    });
    render(<TimeSyncCard timeZoneId="Asia/Seoul" />);
    await screen.findByText("PC 시계 (동기화 안 됨)");

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "지금 동기화" }));
    });

    expect(timeSyncNowMock).toHaveBeenCalled();
    expect(screen.getByText(/인터넷 시간 서버.*time\.windows\.com/)).toBeInTheDocument();
    const detail = screen.getByText(/\+10\.00s/);
    // Same date-time style as the rest of the app (`formatDateTime`), not the old ISO `2026-01-01 10:15:10`.
    expect(detail).toHaveTextContent("마지막 동기화: 2026. 1. 1. 10:15 ·");
    expect(detail.textContent).not.toMatch(/오전|오후|2026-01-01/);
  });

  it("disables the button and shows a busy label while a sync is pending, then re-enables it", async () => {
    let resolveSync: (status: typeof NEVER_SYNCED) => void = () => {};
    timeSyncNowMock.mockReturnValue(
      new Promise((resolve) => {
        resolveSync = resolve;
      }),
    );
    render(<TimeSyncCard timeZoneId="Asia/Seoul" />);
    await screen.findByText("PC 시계 (동기화 안 됨)");

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "지금 동기화" }));
    });

    const busy = screen.getByRole("button", { name: "동기화하는 중…" });
    expect(busy).toBeDisabled();
    expect(busy).toHaveAttribute("aria-busy", "true");
    fireEvent.click(busy);
    expect(timeSyncNowMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveSync(NEVER_SYNCED);
    });

    const idle = screen.getByRole("button", { name: "지금 동기화" });
    expect(idle).toBeEnabled();
    expect(idle).toHaveAttribute("aria-busy", "false");
  });

  it("re-enables the button after a failed sync call", async () => {
    timeSyncNowMock.mockRejectedValue(new Error("boom"));
    render(<TimeSyncCard timeZoneId="Asia/Seoul" />);
    await screen.findByText("PC 시계 (동기화 안 됨)");

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "지금 동기화" }));
    });

    expect(screen.getByRole("button", { name: "지금 동기화" })).toBeEnabled();
  });

  it("shows a friendly message when a sync attempt fails, with the raw error in a title tooltip", async () => {
    timeSyncNowMock.mockResolvedValue({
      isSynchronized: false,
      syncedServer: null,
      lastSyncUtc: null,
      correctionSeconds: 0,
      lastError: "Resource temporarily unavailable (os error 11)",
    });
    render(<TimeSyncCard timeZoneId="Asia/Seoul" />);
    await screen.findByText("PC 시계 (동기화 안 됨)");

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "지금 동기화" }));
    });

    const detail = screen.getByText("시간 서버에 연결할 수 없어 PC 시계를 사용합니다");
    expect(detail).toBeInTheDocument();
    expect(detail).toHaveAttribute("title", "Resource temporarily unavailable (os error 11)");
    expect(screen.queryByText(/os error 11/)).not.toBeInTheDocument();
  });
});
