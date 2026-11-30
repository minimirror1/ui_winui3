import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import "@/i18n";
import { TRANSIENT_SUCCESS_MS } from "@/lib/useTransientSuccess";
import { useOperatingHoursStore } from "@/stores/operatingHoursStore";
import { DevicePane } from "./DevicePane";
import { ServerWriteBar } from "./serverPane/ServerWriteBar";

vi.mock("@/ipc/operatingHours", () => ({
  opsLoadFromServer: vi.fn(),
  opsPushToServer: vi.fn(),
  deviceGetOperatingHours: vi.fn(),
  opsSendToDevice: vi.fn(),
  opsSendToDeviceRange: vi.fn(),
  opsCompareDevice: vi.fn(),
  opsCompareDeviceRange: vi.fn(),
}));
vi.mock("@/ipc/settings", () => ({ getAppSettings: vi.fn() }));
vi.mock("@/ipc/backend", () => ({ backendGetSettings: vi.fn() }));

/** t19-c15b: the write buttons' spinner while their own action runs and the brief check after a success. */
describe("operating hours — button busy + success feedback", () => {
  beforeEach(() => {
    useOperatingHoursStore.getState().reset();
    vi.useFakeTimers();
  });
  afterEach(() => vi.useRealTimers());

  it("서버로 전송 spins while pushing, then shows the check for 1.2 s after the save lands", () => {
    render(<ServerWriteBar isDirty pushBlockedBy={undefined} />);
    const push = screen.getByRole("button", { name: "서버로 전송" });
    expect(push).not.toHaveAttribute("aria-busy");

    act(() => useOperatingHoursStore.setState({ pushing: true }));
    expect(push).toHaveAttribute("aria-busy", "true");
    expect(push.querySelector("[data-pending-spinner]")).not.toBeNull();

    act(() => useOperatingHoursStore.setState({ pushing: false, serverSavedAt: Date.now() }));
    expect(push).not.toHaveAttribute("aria-busy");
    expect(push.querySelector("[data-succeeded-check]")).not.toBeNull();
    act(() => vi.advanceTimersByTime(TRANSIENT_SUCCESS_MS));
    expect(push.querySelector("[data-succeeded-check]")).toBeNull();
  });

  it("이 장치에 보내기 spins only for its own send and checks only on success", () => {
    render(<DevicePane />);
    const sendOne = screen.getByRole("button", { name: "이 장치에 보내기" });
    const compareOne = screen.getByRole("button", { name: "이 장치와 비교" });

    act(() => useOperatingHoursStore.setState({ deviceSending: true }));
    expect(sendOne).toHaveAttribute("aria-busy", "true");
    // Blocked by the shared busy rule, but not the one running.
    expect(compareOne).not.toHaveAttribute("aria-busy");
    expect(compareOne).toBeDisabled();

    act(() =>
      useOperatingHoursStore.setState({
        deviceSending: false,
        deviceSendResult: { deviceId: 1, success: false, message: "nope", at: 1 },
      }),
    );
    expect(sendOne.querySelector("[data-succeeded-check]")).toBeNull();

    act(() =>
      useOperatingHoursStore.setState({ deviceSendResult: { deviceId: 1, success: true, message: "ok", at: 2 } }),
    );
    expect(sendOne.querySelector("[data-succeeded-check]")).not.toBeNull();
    act(() => vi.advanceTimersByTime(TRANSIENT_SUCCESS_MS));
    expect(sendOne.querySelector("[data-succeeded-check]")).toBeNull();
  });
});
