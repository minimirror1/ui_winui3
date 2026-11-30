import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { ROUTER_FUTURE } from "@/routerFuture";
import { TimeSyncBadge } from "./TimeSyncBadge";
import { useTimeSyncStore } from "@/stores/timeSyncStore";
import { getAppSettings, getTimeSyncStatus } from "@/ipc/settings";
import type { TimeSyncStatusDto } from "@/ipc/TimeSyncStatusDto";

vi.mock("@/ipc/settings", () => ({
  getAppSettings: vi.fn(),
  getTimeSyncStatus: vi.fn(),
}));

const getAppSettingsMock = vi.mocked(getAppSettings);
const getTimeSyncStatusMock = vi.mocked(getTimeSyncStatus);

const navigateMock = vi.fn();
vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router-dom")>();
  return { ...actual, useNavigate: () => navigateMock };
});

function renderBadge() {
  return render(
    <MemoryRouter future={ROUTER_FUTURE}>
      <TimeSyncBadge />
    </MemoryRouter>,
  );
}

const UNSYNCED: TimeSyncStatusDto = {
  isSynchronized: false,
  syncedServer: null,
  lastSyncUtc: null,
  correctionSeconds: 0,
  lastError: null,
};

async function flushIpc() {
  await act(async () => {
    await Promise.resolve();
  });
}

describe("TimeSyncBadge", () => {
  beforeEach(() => {
    getAppSettingsMock.mockReset().mockRejectedValue(new Error("no backend"));
    getTimeSyncStatusMock.mockReset().mockResolvedValue(UNSYNCED);
    navigateMock.mockReset();
    useTimeSyncStore.setState({ timeZoneId: "Asia/Seoul", now: new Date(), status: UNSYNCED });
  });

  it("shows the PC-clock badge with the formatted local time when never synced", async () => {
    useTimeSyncStore.setState({ timeZoneId: "Asia/Seoul", now: new Date("2026-01-15T06:30:45Z"), status: UNSYNCED });

    renderBadge();
    await flushIpc();

    const badge = screen.getByRole("button", { name: /PC 시계 사용 중/ });
    expect(badge.querySelector('[aria-hidden="true"]')).toHaveClass("text-[var(--tone-caution)]");
    const title = badge.getAttribute("title") ?? "";
    // The title tooltip now localizes the country name for the active (ko) UI language
    // (`lib/time.ts`'s `localizedCountryName`) instead of always showing the English catalog name.
    expect(title).toContain("KR 대한민국");
    expect(title).toContain("UTC+09:00");
    expect(badge).toHaveTextContent("15:30:45");
  });

  it("falls back to the honest PC-clock badge when get_time_sync_status fails", async () => {
    getTimeSyncStatusMock.mockReset().mockRejectedValue(new Error("command error"));
    useTimeSyncStore.setState({ timeZoneId: "Asia/Seoul", now: new Date("2026-01-15T06:30:45Z"), status: UNSYNCED });

    renderBadge();
    await flushIpc();

    const badge = screen.getByRole("button", { name: /PC 시계 사용 중/ });
    expect(badge.querySelector('[aria-hidden="true"]')).toHaveClass("text-[var(--tone-caution)]");
  });

  it("shows the internet-synced badge using the corrected time once get_time_sync_status reports a sync", async () => {
    getTimeSyncStatusMock.mockReset().mockResolvedValue({
      isSynchronized: true,
      syncedServer: "time.windows.com",
      lastSyncUtc: "2026-01-15T06:30:00.000Z",
      correctionSeconds: 5,
      lastError: null,
    });
    useTimeSyncStore.setState({ timeZoneId: "Asia/Seoul", now: new Date("2026-01-15T06:30:45Z"), status: UNSYNCED });

    renderBadge();
    await flushIpc();

    const badge = screen.getByRole("button", { name: /인터넷 시간 동기화됨/ });
    expect(badge.querySelector('[aria-hidden="true"]')).toHaveClass("bg-[var(--tone-neutral)]");
    expect(badge).toHaveTextContent("15:30:50");
  });

  it("keeps ticking using the corrected instant once a sync status is pushed in (e.g. from time://sync-status)", async () => {
    vi.useFakeTimers();
    try {
      useTimeSyncStore.setState({ timeZoneId: "Asia/Seoul", now: new Date(), status: UNSYNCED });
      renderBadge();
      await act(async () => {
        await Promise.resolve();
      });

      useTimeSyncStore.getState().setStatus({
        isSynchronized: true,
        syncedServer: "time.windows.com",
        lastSyncUtc: new Date().toISOString(),
        correctionSeconds: 5,
        lastError: null,
      });
      await act(async () => {
        await Promise.resolve();
      });

      const beforeTick = screen.getByRole("button", { name: /인터넷 시간 동기화됨/ });
      expect(beforeTick.querySelector('[aria-hidden="true"]')).toHaveClass("bg-[var(--tone-neutral)]");
      const textBeforeTick = beforeTick.textContent;

      await act(async () => {
        vi.advanceTimersByTime(1000);
      });

      const afterTick = screen.getByRole("button", { name: /인터넷 시간 동기화됨/ });
      expect(afterTick.textContent).not.toBe(textBeforeTick);
    } finally {
      vi.useRealTimers();
    }
  });

  // The status text is `sr-only` since C1-5 (the clock chip shortened its visible text to just
  // the time) — `getByText` still finds it, and the screen-reader path stays intact.
  it("shows the synced/PC-clock status as visible text beside the dot, not just in the title (P6 color-only status fix)", async () => {
    useTimeSyncStore.setState({ timeZoneId: "Asia/Seoul", now: new Date("2026-01-15T06:30:45Z"), status: UNSYNCED });

    const { unmount } = renderBadge();
    await flushIpc();
    expect(screen.getByText("PC 시계 사용 중")).toBeInTheDocument();
    unmount();

    getTimeSyncStatusMock.mockReset().mockResolvedValue({
      isSynchronized: true,
      syncedServer: "time.windows.com",
      lastSyncUtc: "2026-01-15T06:30:00.000Z",
      correctionSeconds: 5,
      lastError: null,
    });
    useTimeSyncStore.setState({ timeZoneId: "Asia/Seoul", now: new Date("2026-01-15T06:30:45Z"), status: UNSYNCED });

    renderBadge();
    await flushIpc();
    expect(screen.getByText("인터넷 시간 동기화됨")).toBeInTheDocument();
  });

  it("navigates to /diagnostics/status when clicked", async () => {
    useTimeSyncStore.setState({ timeZoneId: "Asia/Seoul", now: new Date("2026-01-15T06:30:45Z"), status: UNSYNCED });

    renderBadge();
    await flushIpc();

    fireEvent.click(screen.getByRole("button", { name: /PC 시계 사용 중/ }));

    expect(navigateMock).toHaveBeenCalledWith("/diagnostics/status");
  });
});
