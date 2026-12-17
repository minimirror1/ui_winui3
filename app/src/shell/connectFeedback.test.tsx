import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { listSerialPorts, serialConnect, serialStatus } from "@/ipc/serial";
import { connectionInitialState, useConnectionStore } from "@/stores/connectionStore";
import { useDeviceStore } from "@/stores/deviceStore";
import { savedDevicesInitialState, useSavedDevicesStore } from "@/stores/savedDevicesStore";
import { useToastStore } from "@/stores/toastStore";
import { makeDevice } from "@/test/fixtures";
import { ConnectionPanel } from "./ConnectionPanel";
import { useNavigationRequestStore } from "./navigationRequest";

vi.mock("@/ipc/serial", () => ({
  listSerialPorts: vi.fn(),
  serialConnect: vi.fn(),
  serialDisconnect: vi.fn(),
  serialStatus: vi.fn(),
}));

vi.mock("@/ipc/settings", () => ({ setVirtualMode: vi.fn() }));

const CONNECTED_COM3 = { connected: true, port: "COM3", baudRate: 115_200, virtualMode: false };

async function connectFromPanel() {
  render(<ConnectionPanel />);
  await act(async () => {
    await Promise.resolve();
  });
  fireEvent.click(screen.getByRole("button", { name: "연결 끊김" }));
  await act(async () => {
    await Promise.resolve();
  });
  fireEvent.change(screen.getByLabelText("COM 포트"), { target: { value: "COM3" } });
  fireEvent.click(screen.getByRole("button", { name: /^연결$/ }));
  await act(async () => {
    await Promise.resolve();
  });
}

describe("shell — connect success feedback", () => {
  beforeEach(() => {
    useConnectionStore.setState(connectionInitialState);
    useDeviceStore.setState({ devices: {}, order: [] });
    useSavedDevicesStore.setState(savedDevicesInitialState);
    useToastStore.setState({ toasts: [] });
    useNavigationRequestStore.setState({ request: null });
    localStorage.clear();
    vi.mocked(listSerialPorts).mockReset().mockResolvedValue(["COM3"]);
    vi.mocked(serialStatus).mockReset().mockResolvedValue(connectionInitialState.status);
    vi.mocked(serialConnect).mockReset().mockResolvedValue(CONNECTED_COM3);
  });

  it("names the port in a success toast and, with an empty dashboard, offers 장치 찾기 that opens the scan dialog", async () => {
    await connectFromPanel();

    const toasts = useToastStore.getState().toasts;
    expect(toasts).toHaveLength(1);
    expect(toasts[0]).toMatchObject({ message: "COM3에 연결됐습니다", variant: "success" });
    expect(toasts[0].action?.label).toBe("장치 찾기");

    toasts[0].action?.onClick();
    expect(useNavigationRequestStore.getState().request).toEqual({ to: "/dashboard", state: { openScan: true } });
  });

  it("offers no 장치 찾기 when the dashboard already shows devices", async () => {
    useDeviceStore.setState({ devices: { 1: makeDevice({ id: 1 }) }, order: [1] });
    await connectFromPanel();

    const toasts = useToastStore.getState().toasts;
    expect(toasts).toHaveLength(1);
    expect(toasts[0].message).toBe("COM3에 연결됐습니다");
    expect(toasts[0].action).toBeUndefined();
  });

  it("shows no success toast when the connect fails", async () => {
    vi.mocked(serialConnect).mockRejectedValue(new Error("Access is denied"));
    await connectFromPanel();

    expect(useToastStore.getState().toasts.filter((toast) => toast.variant === "success")).toEqual([]);
  });
});
