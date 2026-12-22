import { beforeEach, describe, expect, it, vi } from "vitest";
import { useTimeSyncStore } from "./timeSyncStore";
import { getAppSettings, getTimeSyncStatus } from "@/ipc/settings";
import { DEFAULT_TIME_ZONE_ID } from "@/lib/time";
import type { AppSettingsDto } from "@/ipc/AppSettingsDto";
import type { TimeSyncStatusDto } from "@/ipc/TimeSyncStatusDto";

vi.mock("@/ipc/settings", () => ({
  getAppSettings: vi.fn(),
  getTimeSyncStatus: vi.fn(),
}));

const getAppSettingsMock = vi.mocked(getAppSettings);
const getTimeSyncStatusMock = vi.mocked(getTimeSyncStatus);

function settings(overrides: Partial<AppSettingsDto> = {}): AppSettingsDto {
  return {
    lastComPort: "COM3",
    lastBaudRate: 115_200,
    theme: "Default",
    isVirtualModeEnabled: false,
    isLastPortAutoConnectEnabled: false,
    language: "ko-KR",
    responseTimeoutSeconds: 2,
    isPeriodicPingEnabled: true,
    pingIntervalSeconds: 5,
    pingMissThreshold: 3,
    pingCountryCode: "KR",
    pingTimeZoneId: "Asia/Seoul",
    scanStartId: 1,
    scanEndId: 10,
    ...overrides,
  };
}

const UNSYNCED: TimeSyncStatusDto = {
  isSynchronized: false,
  syncedServer: null,
  lastSyncUtc: null,
  correctionSeconds: 0,
  lastError: null,
};

const SYNCED: TimeSyncStatusDto = {
  isSynchronized: true,
  syncedServer: "time.windows.com",
  lastSyncUtc: "2026-01-01T00:00:00.000Z",
  correctionSeconds: 2.5,
  lastError: null,
};

describe("timeSyncStore", () => {
  beforeEach(() => {
    getAppSettingsMock.mockReset();
    getTimeSyncStatusMock.mockReset();
    useTimeSyncStore.setState({ timeZoneId: DEFAULT_TIME_ZONE_ID, status: UNSYNCED, now: new Date() });
  });

  it("hydrate() picks up the configured zone and a synced status from get_time_sync_status", async () => {
    getAppSettingsMock.mockResolvedValue(settings({ pingTimeZoneId: "America/New_York" }));
    getTimeSyncStatusMock.mockResolvedValue(SYNCED);

    await useTimeSyncStore.getState().hydrate();

    expect(useTimeSyncStore.getState().timeZoneId).toBe("America/New_York");
    expect(useTimeSyncStore.getState().status).toEqual(SYNCED);
  });

  it("hydrate() keeps the honest PC-clock fallback when both calls fail (no backend / web preview)", async () => {
    getAppSettingsMock.mockRejectedValue(new Error("no backend"));
    getTimeSyncStatusMock.mockRejectedValue(new Error("no backend"));

    await useTimeSyncStore.getState().hydrate();

    expect(useTimeSyncStore.getState().timeZoneId).toBe(DEFAULT_TIME_ZONE_ID);
    expect(useTimeSyncStore.getState().status).toEqual(UNSYNCED);
  });

  it("hydrate() keeps the fallback status when only get_time_sync_status fails", async () => {
    getAppSettingsMock.mockResolvedValue(settings({ pingTimeZoneId: "Asia/Tokyo" }));
    getTimeSyncStatusMock.mockRejectedValue(new Error("command error"));

    await useTimeSyncStore.getState().hydrate();

    expect(useTimeSyncStore.getState().timeZoneId).toBe("Asia/Tokyo");
    expect(useTimeSyncStore.getState().status).toEqual(UNSYNCED);
  });

  it("setStatus() applies a status pushed in from the time://sync-status event", () => {
    useTimeSyncStore.getState().setStatus(SYNCED);
    expect(useTimeSyncStore.getState().status).toEqual(SYNCED);
  });

  it("tick() advances now to the current clock", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-01-15T06:30:45Z"));
      useTimeSyncStore.getState().tick();
      expect(useTimeSyncStore.getState().now).toEqual(new Date("2026-01-15T06:30:45Z"));
    } finally {
      vi.useRealTimers();
    }
  });
});
