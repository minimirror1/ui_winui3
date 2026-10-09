import { beforeEach, describe, expect, it, vi } from "vitest";
import { listSerialPorts, serialConnect, serialDisconnect, serialStatus } from "@/ipc/serial";
import { useToastStore } from "@/stores/toastStore";
import { connectionInitialState, useConnectionStore } from "./connectionStore";

vi.mock("@/ipc/serial", () => ({
  listSerialPorts: vi.fn(),
  serialConnect: vi.fn(),
  serialDisconnect: vi.fn(),
  serialStatus: vi.fn(),
}));

const listPortsMock = vi.mocked(listSerialPorts);
const connectMock = vi.mocked(serialConnect);
const disconnectMock = vi.mocked(serialDisconnect);
const statusMock = vi.mocked(serialStatus);

const CONNECTED = { connected: true, port: "COM3", baudRate: 115_200, virtualMode: false };
const DISCONNECTED = { connected: false, port: null, baudRate: null, virtualMode: false };

describe("stores — connectionStore", () => {
  beforeEach(() => {
    useConnectionStore.setState(connectionInitialState);
    listPortsMock.mockReset();
    connectMock.mockReset();
    disconnectMock.mockReset();
    statusMock.mockReset();
  });

  it("shares a connect result across every consumer of the store", async () => {
    connectMock.mockResolvedValue(CONNECTED);

    await useConnectionStore.getState().connect("COM3", 115_200, false);

    expect(useConnectionStore.getState().status).toEqual(CONNECTED);
    expect(useConnectionStore.getState().connecting).toBe(false);
    expect(useConnectionStore.getState().error).toBeNull();
  });

  it("shares a disconnect result and clears it back to disconnected", async () => {
    useConnectionStore.setState({ status: CONNECTED });
    disconnectMock.mockResolvedValue(DISCONNECTED);

    await useConnectionStore.getState().disconnect();

    expect(useConnectionStore.getState().status).toEqual(DISCONNECTED);
  });

  it("records a connect failure without touching the last-known status", async () => {
    useConnectionStore.setState({ status: DISCONNECTED });
    connectMock.mockRejectedValue(new Error("port busy"));

    const result = await useConnectionStore.getState().connect("COM3", 115_200, false);

    expect(result).toBeNull();
    expect(useConnectionStore.getState().error).toBe("port busy");
    expect(useConnectionStore.getState().status).toEqual(DISCONNECTED);
    expect(useConnectionStore.getState().connecting).toBe(false);
  });

  it("refreshPorts replaces the port list on success and clears it on failure", async () => {
    listPortsMock.mockResolvedValueOnce(["COM3", "COM4"]);
    await useConnectionStore.getState().refreshPorts();
    expect(useConnectionStore.getState().ports).toEqual(["COM3", "COM4"]);

    listPortsMock.mockRejectedValueOnce(new Error("no backend"));
    await useConnectionStore.getState().refreshPorts();
    expect(useConnectionStore.getState().ports).toEqual([]);
  });

  it("refreshStatus leaves the last-known status in place when the call fails", async () => {
    useConnectionStore.setState({ status: CONNECTED });
    statusMock.mockRejectedValueOnce(new Error("no backend"));

    const result = await useConnectionStore.getState().refreshStatus();

    expect(result).toBeNull();
    expect(useConnectionStore.getState().status).toEqual(CONNECTED);
  });

  describe("applyConnectionChanged", () => {
    beforeEach(() => {
      useToastStore.setState({ toasts: [] });
    });

    it("updates the status and toasts when connected transitions to disconnected", () => {
      useConnectionStore.setState({ status: CONNECTED });

      useConnectionStore.getState().applyConnectionChanged(DISCONNECTED);

      expect(useConnectionStore.getState().status).toEqual(DISCONNECTED);
      expect(useToastStore.getState().toasts).toHaveLength(1);
    });

    it("does not toast when already disconnected", () => {
      useConnectionStore.setState({ status: DISCONNECTED });

      useConnectionStore.getState().applyConnectionChanged(DISCONNECTED);

      expect(useToastStore.getState().toasts).toHaveLength(0);
    });

    it("does not toast on a connected->connected update", () => {
      useConnectionStore.setState({ status: CONNECTED });

      useConnectionStore.getState().applyConnectionChanged(CONNECTED);

      expect(useToastStore.getState().toasts).toHaveLength(0);
    });
  });
});
