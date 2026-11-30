import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { ROUTER_FUTURE } from "@/routerFuture";
import { devicePing, deviceGetFiles, deviceGetMotors } from "@/ipc/device";
import type { FileListingDto } from "@/ipc/FileListingDto";
import type { MotorDto } from "@/ipc/MotorDto";
import i18n from "@/i18n";
import { makeDevice } from "@/test/fixtures";
import { useDeviceDetailStore } from "@/stores/deviceDetailStore";
import { DeviceDetailPage } from "./DeviceDetailPage";

// Only the loaders under test are faked; everything else keeps the real (rejecting, no Tauri)
// IPC the other page tests run against.
vi.mock("@/ipc/device", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/ipc/device")>()),
  devicePing: vi.fn(),
  deviceGetFiles: vi.fn(),
  deviceGetMotors: vi.fn(),
}));

const ping = vi.mocked(devicePing);
const getFiles = vi.mocked(deviceGetFiles);
const getMotors = vi.mocked(deviceGetMotors);

const DEVICE_ID = 3;

const OK_LISTING: FileListingDto = {
  success: true,
  entries: [],
  statusMessage: "No files found.",
  errorDetail: "",
  motionDataCount: 0,
};

const FAILED_LISTING: FileListingDto = {
  success: false,
  entries: [],
  statusMessage: "Failed to load files: No response from device.",
  errorDetail: "No response from device.",
  motionDataCount: 0,
};

const MOTOR = { id: 1, displayId: "1-1", minAngle: 0, maxAngle: 180 } as MotorDto;

async function flush() {
  await act(async () => {
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
  });
}

function renderPage(search = "") {
  render(
    <MemoryRouter future={ROUTER_FUTURE} initialEntries={[`/devices/${DEVICE_ID}${search}`]}>
      <DeviceDetailPage deviceId={DEVICE_ID} />
    </MemoryRouter>,
  );
}

function alertWith(text: string) {
  const alert = screen.getAllByRole("alert").find((el) => el.textContent?.includes(text));
  if (!alert) throw new Error(`no alert containing ${text}`);
  return alert;
}

describe("DeviceDetailPage — per-section load errors (ko)", () => {
  beforeEach(() => {
    ping.mockReset();
    getFiles.mockReset();
    getMotors.mockReset();
    ping.mockResolvedValue(makeDevice({ id: DEVICE_ID, name: "Dino" }));
    getFiles.mockResolvedValue(OK_LISTING);
  });

  afterEach(async () => {
    act(() => useDeviceDetailStore.getState().reset());
    await act(async () => {
      await i18n.changeLanguage("ko");
    });
  });

  it("shows a Korean motors alert, folds the raw detail, and retry reloads motors", async () => {
    getMotors.mockRejectedValueOnce(new Error("serial port closed"));
    renderPage();
    await flush();
    await act(async () => {
      await useDeviceDetailStore.getState().fetchMotors(DEVICE_ID);
    });

    const alert = alertWith("모터 정보를 불러오지 못했어요.");
    // No English sentence in the Korean alert, and the raw text stays folded away.
    expect(alert.textContent).not.toMatch(/[A-Za-z]/);
    expect(screen.queryByText("serial port closed")).not.toBeInTheDocument();

    fireEvent.click(within(alert).getByRole("button", { name: "자세히" }));
    expect(within(alert).getByText("serial port closed")).toBeInTheDocument();

    getMotors.mockResolvedValueOnce([MOTOR]);
    await act(async () => {
      fireEvent.click(within(alert).getByRole("button", { name: "다시 불러오기" }));
    });
    await flush();

    expect(getMotors).toHaveBeenCalledTimes(2);
    expect(getMotors).toHaveBeenLastCalledWith(DEVICE_ID);
    expect(screen.queryByText("모터 정보를 불러오지 못했어요.")).not.toBeInTheDocument();
  });

  it("shows a files failure as its own alert whose retry reloads the file list", async () => {
    getFiles.mockResolvedValueOnce(FAILED_LISTING);
    getMotors.mockRejectedValueOnce(new Error("serial port closed"));
    renderPage();
    await flush();
    await act(async () => {
      await useDeviceDetailStore.getState().fetchMotors(DEVICE_ID);
    });

    expect(screen.getAllByRole("alert")).toHaveLength(2);
    const files = alertWith("파일 목록을 불러오지 못했어요.");
    expect(files.textContent).not.toContain("모터");
    expect(files.textContent).not.toMatch(/[A-Za-z]/);

    await act(async () => {
      fireEvent.click(within(files).getByRole("button", { name: "다시 불러오기" }));
    });
    await flush();

    expect(getFiles).toHaveBeenCalledTimes(2);
    expect(getMotors).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("파일 목록을 불러오지 못했어요.")).not.toBeInTheDocument();
    // The motors alert is untouched by the files retry.
    expect(alertWith("모터 정보를 불러오지 못했어요.")).toBeInTheDocument();
  });

  it("renders the motor count in Korean on the 점검 tab", async () => {
    getMotors.mockResolvedValue([MOTOR, { ...MOTOR, id: 2, displayId: "1-2" }]);
    renderPage("?tab=inspect");
    await flush();

    expect(screen.getByText("모터 2개를 불러왔어요.")).toBeInTheDocument();
    expect(screen.queryByText(/Loaded/)).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("uses the English strings when the UI language is English", async () => {
    await act(async () => {
      await i18n.changeLanguage("en");
    });
    getMotors.mockRejectedValueOnce(new Error("serial port closed"));
    renderPage();
    await flush();
    await act(async () => {
      await useDeviceDetailStore.getState().fetchMotors(DEVICE_ID);
    });

    const alert = alertWith("Couldn't load the motors.");
    expect(within(alert).getByRole("button", { name: "Retry" })).toBeInTheDocument();
    expect(within(alert).getByRole("button", { name: "Details" })).toBeInTheDocument();
  });
});
