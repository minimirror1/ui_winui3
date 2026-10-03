import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import {
  getAppSettings,
  getTimeSyncStatus,
  pingPayloadPreview,
  settingsPatch,
} from "@/ipc/settings";
import type { AppSettingsDto } from "@/ipc/AppSettingsDto";
import { CommunicationSection } from "./CommunicationSection";

vi.mock("@/ipc/settings", () => ({
  getAppSettings: vi.fn(),
  settingsPatch: vi.fn(),
  pingPayloadPreview: vi.fn(),
  getTimeSyncStatus: vi.fn(),
  timeSyncNow: vi.fn(),
}));

const getAppSettingsMock = vi.mocked(getAppSettings);
const settingsPatchMock = vi.mocked(settingsPatch);
const pingPayloadPreviewMock = vi.mocked(pingPayloadPreview);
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
    pingCountryCode: "KR",
    pingTimeZoneId: "Asia/Seoul",
    scanStartId: 1,
    scanEndId: 10,
    ...overrides,
  };
}

describe("Settings — Communication section", () => {
  beforeEach(() => {
    getAppSettingsMock.mockReset().mockResolvedValue(settings());
    settingsPatchMock.mockReset().mockImplementation(async (patch) => settings(patch as never));
    pingPayloadPreviewMock.mockReset().mockResolvedValue({ text: "KR 2026-01-01", payloadHex: "01 02" });
    getTimeSyncStatusMock.mockReset().mockResolvedValue({
      isSynchronized: false,
      syncedServer: null,
      lastSyncUtc: null,
      correctionSeconds: 0,
      lastError: null,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("hydrates every field from get_app_settings", async () => {
    getAppSettingsMock.mockResolvedValue(
      settings({ responseTimeoutSeconds: 3.5, pingIntervalSeconds: 7, pingCountryCode: "US" }),
    );
    render(<CommunicationSection />);

    expect(await screen.findByLabelText("응답 타임아웃")).toHaveValue(3.5);
    expect(screen.getByLabelText("PING 주기")).toHaveValue(7);
    expect(screen.getByLabelText("국가 코드")).toHaveValue("US");
  });

  it("clamps the response timeout to [0.1, 60] and rounds to one decimal on blur", async () => {
    render(<CommunicationSection />);
    const input = await screen.findByLabelText("응답 타임아웃");

    await act(async () => {
      fireEvent.change(input, { target: { value: "99.37" } });
      fireEvent.blur(input);
    });

    expect(input).toHaveValue(60);
    expect(settingsPatchMock).toHaveBeenCalledWith({ responseTimeoutSeconds: 60 });
  });

  it("clamps the ping interval below the minimum up to 0.1", async () => {
    render(<CommunicationSection />);
    const input = await screen.findByLabelText("PING 주기");

    await act(async () => {
      fireEvent.change(input, { target: { value: "0" } });
      fireEvent.blur(input);
    });

    expect(input).toHaveValue(0.1);
    expect(settingsPatchMock).toHaveBeenCalledWith({ pingIntervalSeconds: 0.1 });
  });

  it("swaps a reversed scan range back into start <= end on blur", async () => {
    render(<CommunicationSection />);
    const start = await screen.findByLabelText("시작 ID");
    const end = screen.getByLabelText("끝 ID");

    await act(async () => {
      fireEvent.change(start, { target: { value: "200" } });
      fireEvent.change(end, { target: { value: "50" } });
      fireEvent.blur(end);
    });

    expect(start).toHaveValue(50);
    expect(end).toHaveValue(200);
    expect(settingsPatchMock).toHaveBeenCalledWith({ scanStartId: 50, scanEndId: 200 });
  });

  it("selecting a time zone updates the country code and persists both", async () => {
    render(<CommunicationSection />);
    const select = await screen.findByLabelText("시간대");

    await act(async () => {
      fireEvent.change(select, { target: { value: "America/New_York" } });
    });

    expect(screen.getByLabelText("국가 코드")).toHaveValue("US");
    expect(settingsPatchMock).toHaveBeenCalledWith({
      pingTimeZoneId: "America/New_York",
      pingCountryCode: "US",
    });
  });

  it("committing a country code upper-cases it and selects that country's first time zone", async () => {
    render(<CommunicationSection />);
    const countryCode = await screen.findByLabelText("국가 코드");

    await act(async () => {
      fireEvent.change(countryCode, { target: { value: "us" } });
      fireEvent.blur(countryCode);
    });

    expect(countryCode).toHaveValue("US");
    expect(screen.getByLabelText("시간대")).toHaveValue("America/New_York");
    expect(settingsPatchMock).toHaveBeenCalledWith({
      pingCountryCode: "US",
      pingTimeZoneId: "America/New_York",
    });
  });

  it("committing a country code the catalog has no zone for saves the country code alone", async () => {
    render(<CommunicationSection />);
    const countryCode = await screen.findByLabelText("국가 코드");

    await act(async () => {
      fireEvent.change(countryCode, { target: { value: "ZZ" } });
      fireEvent.blur(countryCode);
    });

    expect(settingsPatchMock).toHaveBeenCalledWith({ pingCountryCode: "ZZ" });
    expect(screen.getByLabelText("시간대")).toHaveValue("Asia/Seoul");
  });

  it("committing an invalid country code normalizes it to KR and its time zone", async () => {
    render(<CommunicationSection />);
    const countryCode = await screen.findByLabelText("국가 코드");

    await act(async () => {
      fireEvent.change(countryCode, { target: { value: "USA" } });
      fireEvent.blur(countryCode);
    });

    expect(countryCode).toHaveValue("KR");
    expect(settingsPatchMock).toHaveBeenCalledWith({
      pingCountryCode: "KR",
      pingTimeZoneId: "Asia/Seoul",
    });
  });

  it("shows the live payload preview from ping_payload_preview", async () => {
    render(<CommunicationSection />);

    expect(await screen.findByText("KR 2026-01-01")).toBeInTheDocument();
    expect(screen.getByText("payload: 01 02")).toBeInTheDocument();
  });

  it("toggling periodic PING persists the new value", async () => {
    render(<CommunicationSection />);
    const toggle = await screen.findByLabelText("주기 PING");

    await act(async () => {
      fireEvent.click(toggle);
    });

    expect(settingsPatchMock).toHaveBeenCalledWith({ isPeriodicPingEnabled: false });
  });
});
