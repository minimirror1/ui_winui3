import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { listen } from "@tauri-apps/api/event";
import { opsLoadFromServer, opsSendToDevice, opsSendToDeviceRange } from "@/ipc/operatingHours";
import type { OperatingHoursLoadResultDto } from "@/ipc/OperatingHoursLoadResultDto";
import { useOperatingHoursStore } from "@/stores/operatingHoursStore";
import { HoursTab } from "@/routes/setup/HoursTab";
import OperatingHoursRoute from "./index";

vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

vi.mock("@/ipc/operatingHours", () => ({
  opsLoadFromServer: vi.fn().mockRejectedValue(new Error("no tauri backend")),
  opsPushToServer: vi.fn(),
  deviceGetOperatingHours: vi.fn().mockRejectedValue(new Error("no tauri backend")),
  opsSendToDevice: vi.fn(),
  opsSendToDeviceRange: vi.fn(),
  opsCompareDevice: vi.fn(),
  opsCompareDeviceRange: vi.fn(),
}));

vi.mock("@/ipc/settings", () => ({
  getAppSettings: vi.fn().mockRejectedValue(new Error("no tauri backend")),
}));

vi.mock("@/ipc/backend", () => ({
  backendGetSettings: vi.fn().mockRejectedValue(new Error("no tauri backend")),
}));

/** Lets the page's hydrate() → loadFromServer() chain (several awaited IPC calls) settle. */
async function flush() {
  for (let i = 0; i < 10; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

describe("Operating Hours — page composition", () => {
  beforeEach(() => {
    useOperatingHoursStore.getState().reset();
    vi.mocked(listen).mockResolvedValue(() => {});
  });

  it("composes the server pane and device pane (title now lives in the Setup tab bar, §A2)", async () => {
    render(<OperatingHoursRoute />);

    expect(screen.getByText("서버 마스터 스케줄")).toBeInTheDocument();
    expect(screen.getByText("장치 저장 스케줄")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /서버에서 불러오기$/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /서버로 전송$/ })).toBeInTheDocument();

    // Every day row renders once in each pane.
    expect(screen.getAllByText("월")).toHaveLength(2);
    expect(screen.getAllByText("일")).toHaveLength(2);

    // Flushes the rejected hydrate()/loadFromServer() IPC calls (no Tauri backend in tests).
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
  });

  it("does not render a header back button (BLOCKED row — intentionally omitted)", async () => {
    render(<OperatingHoursRoute />);

    expect(screen.queryByRole("button", { name: /뒤로/ })).not.toBeInTheDocument();

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
  });
});

/** A server load that succeeds — the moment the removed countdown badge used to appear. */
const LOADED: OperatingHoursLoadResultDto = {
  success: true,
  fromCache: false,
  message: "Loaded operating hours from server.",
  code: null,
  schedule: {
    storeId: "store-1",
    storeName: "Store One",
    timezone: "Asia/Seoul",
    modifiedAt: null,
    checksum: 123,
    days: ["MON", "TUE", "WED", "THU", "FRI"]
      .map((dayOfWeek) => ({ dayOfWeek, openMinutes: 540, closeMinutes: 1320 }))
      .concat(["SAT", "SUN"].map((dayOfWeek) => ({ dayOfWeek, openMinutes: 0, closeMinutes: 0 }))),
  },
};

const TWO_HOURS_MS = 2 * 60 * 60 * 1000;

/**
 * The automatic operating-hours sync (a push to every device at startup and at each top of the
 * hour, with a countdown badge on this page) was removed: a schedule now reaches a device only
 * when the operator presses a send button. Opening the page only *loads* the server schedule.
 */
describe("Operating Hours — nothing sends a schedule on its own", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useOperatingHoursStore.getState().reset();
    vi.mocked(listen).mockReset();
    vi.mocked(listen).mockResolvedValue(() => {});
    vi.mocked(opsSendToDevice).mockClear();
    vi.mocked(opsSendToDeviceRange).mockClear();
    vi.mocked(opsLoadFromServer).mockClear();
    vi.mocked(opsLoadFromServer).mockResolvedValue(LOADED);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("listens only for batch progress — no countdown event to arm anything", async () => {
    render(<HoursTab />);
    await flush();

    expect(vi.mocked(listen).mock.calls.map(([event]) => event)).toEqual(["ops://batch-progress"]);
  });

  it("shows no countdown badge after a successful server load, whatever the backend emits", async () => {
    type Handler = (event: { payload: unknown }) => void;
    const listeners = new Map<string, Handler>();
    vi.mocked(listen).mockImplementation(async (event, handler) => {
      listeners.set(event, handler as unknown as Handler);
      return () => {};
    });

    render(<HoursTab />);
    await flush();

    // The load did succeed — this is the state the badge used to appear in.
    expect(opsLoadFromServer).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/서버에서 로드됨/)).toBeInTheDocument();

    // The backend used to follow a good load with a 60-second countdown event. Hand that payload
    // to every listener the page registered for anything but batch progress: none may react.
    await act(async () => {
      for (const [event, handler] of listeners) {
        if (event !== "ops://batch-progress") {
          handler({ payload: { secondsRemaining: 60 } });
        }
      }
    });
    expect(screen.queryByText(/자동 동기화/)).not.toBeInTheDocument();

    await act(async () => {
      vi.advanceTimersByTime(TWO_HOURS_MS);
    });
    expect(screen.queryByText(/자동 동기화/)).not.toBeInTheDocument();
  });

  it("writes to no device on mount, on a successful load, or as two top-of-the-hour marks pass", async () => {
    render(<HoursTab />);
    await flush();

    await act(async () => {
      vi.advanceTimersByTime(TWO_HOURS_MS);
    });

    expect(opsSendToDevice).not.toHaveBeenCalled();
    expect(opsSendToDeviceRange).not.toHaveBeenCalled();
  });
});
