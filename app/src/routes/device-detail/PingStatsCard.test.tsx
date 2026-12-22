import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { PingStatsCard } from "./PingStatsCard";
import { deviceResetPingStats } from "@/ipc/device";
import { useDeviceDetailStore } from "@/stores/deviceDetailStore";
import { useDeviceStore } from "@/stores/deviceStore";
import { makeDevice } from "@/test/fixtures";

vi.mock("@/ipc/device", () => ({ deviceResetPingStats: vi.fn() }));

const resetMock = vi.mocked(deviceResetPingStats);
const silent = makeDevice({
  id: 3,
  isConnected: false,
  pingOk: 1234,
  pingTotal: 1250,
  consecutivePingMisses: 4,
});
const reset = () => screen.getByRole("button", { name: "집계 초기화" });

describe("PingStatsCard", () => {
  beforeEach(() => {
    resetMock.mockReset().mockResolvedValue(undefined);
    useDeviceStore.setState({ devices: {} });
    useDeviceDetailStore.setState({ device: null });
  });

  it("shows the rate, answered/sent and the misses of the dashboard's live entry", () => {
    useDeviceStore.setState({ devices: { 3: silent } });
    // A silent device's detail ping finds nothing: the page's own snapshot is empty.
    render(<PingStatsCard deviceId={3} device={null} />);

    expect(screen.getByText("98.7%")).toBeInTheDocument();
    expect(screen.getByText("1,234 / 1,250")).toBeInTheDocument();
    expect(screen.getByText("연속 4회 무응답")).toBeInTheDocument();
  });

  it("shows a dash and no miss line before the first PING, with nothing to reset", () => {
    render(<PingStatsCard deviceId={3} device={makeDevice({ id: 3 })} />);

    expect(screen.getByText("—")).toBeInTheDocument();
    expect(screen.getByText("0 / 0")).toBeInTheDocument();
    expect(screen.queryByText(/무응답/)).not.toBeInTheDocument();
    expect(reset()).toBeDisabled();
  });

  it("집계 초기화 resets this device and clears a snapshot no status event will update", async () => {
    useDeviceDetailStore.setState({ device: silent });
    render(<PingStatsCard deviceId={3} device={silent} />);

    await act(async () => {
      fireEvent.click(reset());
    });

    expect(resetMock).toHaveBeenCalledWith(3);
    expect(useDeviceDetailStore.getState().device).toEqual({ ...silent, pingOk: 0, pingTotal: 0 });
  });

  it("a refused reset leaves the figures", async () => {
    resetMock.mockRejectedValue(new Error("disk full"));
    useDeviceDetailStore.setState({ device: silent });
    render(<PingStatsCard deviceId={3} device={silent} />);

    await act(async () => {
      fireEvent.click(reset());
    });

    expect(useDeviceDetailStore.getState().device).toEqual(silent);
  });
});
