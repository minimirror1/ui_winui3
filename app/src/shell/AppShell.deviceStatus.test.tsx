import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { listen } from "@tauri-apps/api/event";
import { Link, MemoryRouter, Route, Routes } from "react-router";
import { DEVICE_STATUS_CHANGED_EVENT } from "@/ipc/events";
import { MotionControlCard } from "@/routes/device-detail/MotionControlCard";
import { useDeviceStore } from "@/stores/deviceStore";
import { makeDevice } from "@/test/fixtures";
import { AppShell } from "./AppShell";

type ListenCallback = (event: { payload: unknown }) => void;
const listenCallbacks: Record<string, ListenCallback> = {};

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn((event: string, callback: ListenCallback) => {
    listenCallbacks[event] = callback;
    return Promise.resolve(vi.fn());
  }),
}));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ minimize: vi.fn(), toggleMaximize: vi.fn(), close: vi.fn() }),
}));
vi.mock("@/ipc/app", () => ({ getAppVersion: vi.fn().mockResolvedValue("1.2.3") }));
vi.mock("@/ipc/settings", () => ({
  getAppSettings: vi.fn().mockRejectedValue(new Error("no backend")),
  getTimeSyncStatus: vi.fn().mockRejectedValue(new Error("no backend")),
  setVirtualMode: vi.fn(),
}));
vi.mock("@/ipc/serial", () => ({
  listSerialPorts: vi.fn().mockRejectedValue(new Error("no backend")),
  serialConnect: vi.fn(),
  serialDisconnect: vi.fn(),
  serialStatus: vi.fn().mockRejectedValue(new Error("no backend")),
}));
vi.mock("@/ipc/device");
vi.mock("./SidebarTrafficIndicators", () => ({ SidebarTrafficIndicators: () => null }));

const PLAYING = makeDevice({
  id: 3,
  motionState: "Playing",
  motionCurrentTimeMs: 10_000,
  motionTotalTimeMs: 180_000,
});

/** The transport bar's current/total pair. */
function timelineText() {
  const labels = screen.getByLabelText("모션 위치").parentElement!.querySelectorAll("span");
  return `${labels[0].textContent} / ${labels[1].textContent}`;
}

/**
 * Playback time froze on the device-detail transport bar: only the dashboard page subscribed to
 * `device://status-changed`, and opening `/devices/:id` unmounts it. The shell owns the one
 * subscription now, so status pings keep reaching `deviceStore` on every shell route.
 */
describe("AppShell — device://status-changed outside the dashboard", () => {
  beforeEach(() => {
    for (const key of Object.keys(listenCallbacks)) delete listenCallbacks[key];
    vi.mocked(listen).mockClear();
    useDeviceStore.setState({ devices: {}, order: [], lastSeenAt: {} });
    useDeviceStore.getState().addFoundDevice(PLAYING);
  });

  it("keeps the detail transport bar's current time advancing after leaving the dashboard", async () => {
    render(
      <MemoryRouter initialEntries={["/dashboard"]}>
        <Routes>
          <Route element={<AppShell />}>
            <Route path="/dashboard" element={<Link to="/devices/3">open detail</Link>} />
            <Route path="/devices/:deviceId" element={<MotionControlCard deviceId={3} device={PLAYING} />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );
    await act(async () => {
      await Promise.resolve();
    });

    fireEvent.click(screen.getByRole("link", { name: "open detail" }));
    expect(timelineText()).toBe("00:10 / 03:00");

    act(() => {
      listenCallbacks[DEVICE_STATUS_CHANGED_EVENT]?.({ payload: { ...PLAYING, motionCurrentTimeMs: 21_000 } });
    });
    expect(timelineText()).toBe("00:21 / 03:00");
    expect(useDeviceStore.getState().devices[3].motionCurrentTimeMs).toBe(21_000);

    // Exactly one subscription — the dashboard no longer adds its own.
    const statusListens = vi.mocked(listen).mock.calls.filter(([event]) => event === DEVICE_STATUS_CHANGED_EVENT);
    expect(statusListens).toHaveLength(1);
  });
});
