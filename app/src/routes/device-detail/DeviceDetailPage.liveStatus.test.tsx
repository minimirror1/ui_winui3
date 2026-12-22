import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { deviceGetFiles, deviceMotionCtrl, devicePing } from "@/ipc/device";
import type { DeviceDto } from "@/ipc/DeviceDto";
import { useDeviceStatusEvents } from "@/shell/useDeviceStatusEvents";
import { useDeviceDetailStore } from "@/stores/deviceDetailStore";
import { useDeviceStore } from "@/stores/deviceStore";
import { makeDevice } from "@/test/fixtures";
import { DeviceDetailPage } from "./DeviceDetailPage";

let emitStatus: ((event: { payload: DeviceDto }) => void) | undefined;

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn((event: string, callback: (event: { payload: DeviceDto }) => void) => {
    if (event === "device://status-changed") emitStatus = callback;
    return Promise.resolve(() => {});
  }),
}));

vi.mock("@/ipc/device", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/ipc/device")>()),
  devicePing: vi.fn(),
  deviceGetFiles: vi.fn(),
  deviceMotionCtrl: vi.fn(),
}));

const STOPPED = makeDevice({
  id: 3,
  statusMessage: "Stopped",
  motionState: "Stopped",
  powerStatus: "ON",
});

async function flush() {
  await act(async () => {
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
  });
}

/** The page with the shell's status listener beside it, as `AppShell` mounts them. */
function Harness() {
  useDeviceStatusEvents();
  return <DeviceDetailPage deviceId={3} />;
}

async function renderPage() {
  render(
    <MemoryRouter>
      <Harness />
    </MemoryRouter>,
  );
  await flush();
}

function emit(overrides: Partial<DeviceDto>) {
  act(() => emitStatus?.({ payload: { ...STOPPED, ...overrides } }));
}

const header = () => within(screen.getByTestId("device-header-accent").parentElement!);
const transportBar = () =>
  within(screen.getByRole("heading", { name: "장치상태" }).parentElement!);

describe("DeviceDetailPage — live status while the page stays open", () => {
  beforeEach(() => {
    emitStatus = undefined;
    vi.mocked(devicePing).mockResolvedValue(STOPPED);
    vi.mocked(deviceGetFiles).mockResolvedValue({
      success: true,
      entries: [],
      statusMessage: "No files found.",
      errorDetail: "",
      motionDataCount: 0,
    });
    useDeviceStore.setState({ devices: { 3: STOPPED }, order: [3] });
  });

  afterEach(() => {
    act(() => {
      useDeviceDetailStore.getState().reset();
      useDeviceStore.setState({ devices: {}, order: [] });
    });
  });

  it("moves the header and the transport bar together through error, recovery and silence", async () => {
    await renderPage();
    expect(header().getByText("정지")).toBeInTheDocument();

    emit({ hasError: true });
    expect(header().getByText("오류")).toBeInTheDocument();
    expect(transportBar().getByText("오류")).toBeInTheDocument();

    emit({ hasError: false });
    expect(header().queryByText("오류")).not.toBeInTheDocument();
    expect(header().getByText("정지")).toBeInTheDocument();
    expect(transportBar().getByText("정지")).toBeInTheDocument();

    emit({ isConnected: false, powerStatus: "OFF" });
    expect(header().getByText("응답 없음")).toBeInTheDocument();
    expect(transportBar().getByText("응답 없음")).toBeInTheDocument();
  });

  it("shows a motion command's result in the header, not the older dashboard copy", async () => {
    vi.mocked(deviceMotionCtrl).mockResolvedValue({
      ...STOPPED,
      statusMessage: "Playing",
      motionState: "Playing",
    });
    await renderPage();

    fireEvent.click(screen.getByRole("button", { name: "재생" }));
    await flush();

    expect(useDeviceStore.getState().devices[3].motionState).toBe("Stopped");
    expect(header().getByText("재생")).toBeInTheDocument();
  });
});
