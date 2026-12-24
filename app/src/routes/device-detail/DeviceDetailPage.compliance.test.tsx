import { afterEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { deviceMotorPollingEnsure, deviceMotorPollingStop } from "@/ipc/device";
import { complianceInitialState, useComplianceStore } from "@/stores/complianceStore";
import { useDeviceDetailStore } from "@/stores/deviceDetailStore";
import { DeviceDetailPage } from "./DeviceDetailPage";

vi.mock("@/ipc/device", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/ipc/device")>()),
  deviceMotorPollingEnsure: vi.fn(() => Promise.resolve()),
  deviceMotorPollingStop: vi.fn(() => Promise.resolve()),
}));

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe("점검 tab during a compliance test", () => {
  afterEach(() => {
    act(() => {
      useComplianceStore.setState(complianceInitialState);
      useDeviceDetailStore.getState().reset();
    });
  });

  it("stops motor polling while the test runs and starts it again afterwards", async () => {
    render(
      <MemoryRouter initialEntries={["/?tab=inspect"]}>
        <DeviceDetailPage deviceId={3} />
      </MemoryRouter>,
    );
    await flush();
    expect(screen.getByRole("heading", { name: "펌웨어 프로토콜 구현도 검사" })).toBeInTheDocument();
    expect(deviceMotorPollingEnsure).toHaveBeenCalledTimes(1);
    expect(deviceMotorPollingStop).not.toHaveBeenCalled();

    act(() => useComplianceStore.setState({ runningDeviceId: 3 }));
    await flush();
    expect(deviceMotorPollingStop).toHaveBeenCalledTimes(1);
    expect(deviceMotorPollingEnsure).toHaveBeenCalledTimes(1);

    act(() => useComplianceStore.setState({ runningDeviceId: null }));
    await flush();
    expect(deviceMotorPollingEnsure).toHaveBeenCalledTimes(2);
  });
});
