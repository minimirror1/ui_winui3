import { beforeEach, describe, expect, it, vi } from "vitest";
import { listSerialPorts, serialConnect, serialDisconnect, serialStatus } from "@/ipc/serial";
import { useHelpStore } from "@/stores/helpStore";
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

    await useConnectionStore.getState().connect("COM3", 115_200, false, "xbee");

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

  it("records a classified connect failure without touching the last-known status", async () => {
    useConnectionStore.setState({ status: DISCONNECTED });
    connectMock.mockRejectedValue(new Error("failed to open serial port COM3: Device or resource busy"));

    const result = await useConnectionStore.getState().connect("COM3", 115_200, false, "xbee");

    expect(result).toBeNull();
    expect(useConnectionStore.getState().error).toEqual({
      kind: "portBusy",
      key: "BackendError_PortBusy",
      params: { port: "COM3" },
      detail: "failed to open serial port COM3: Device or resource busy",
      operation: "connect",
    });
    expect(useConnectionStore.getState().status).toEqual(DISCONNECTED);
    expect(useConnectionStore.getState().connecting).toBe(false);
  });

  it.each([
    ["failed to open serial port COM3: Access is denied.", "accessDenied"],
    ["failed to open serial port COM3: Port busy", "portBusy"],
    ["failed to open serial port /dev/ttyUSB0: No such file or directory", "portNotFound"],
    ["failed to open serial port COM3: The system cannot find the file specified.", "portNotFound"],
    ["serial read timed out", "timeout"],
    ["something odd", "unknown"],
  ])("classifies %j as %s", async (raw, kind) => {
    connectMock.mockRejectedValue(new Error(raw));

    await useConnectionStore.getState().connect("COM3", 115_200, false, "xbee");

    expect(useConnectionStore.getState().error).toMatchObject({ kind, detail: raw });
  });

  it("retryConnect reuses the last connect arguments and a success clears the error", async () => {
    connectMock.mockRejectedValueOnce(new Error("failed to open serial port COM7: Access is denied."));
    await useConnectionStore.getState().connect("COM7", 57_600, false, "xbee");
    expect(useConnectionStore.getState().error).not.toBeNull();

    connectMock.mockResolvedValueOnce(CONNECTED);
    await useConnectionStore.getState().retryConnect();

    expect(connectMock).toHaveBeenNthCalledWith(2, { port: "COM7", baudRate: 57_600, virtualMode: false, linkKind: "xbee" });
    expect(useConnectionStore.getState().error).toBeNull();
    expect(useConnectionStore.getState().status).toEqual(CONNECTED);
  });

  it("retryConnect does nothing before any connect attempt", async () => {
    expect(await useConnectionStore.getState().retryConnect()).toBeNull();
    expect(connectMock).not.toHaveBeenCalled();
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

  it("applyBoardState takes only the board's answer, and only for the open port", () => {
    useConnectionStore.setState({ status: { ...CONNECTED, linkKind: "direct" } });
    const { applyBoardState } = useConnectionStore.getState();

    applyBoardState({ ...CONNECTED, port: "COM9", boardResponding: true });
    expect(useConnectionStore.getState().status.boardResponding).toBeUndefined();

    applyBoardState({ ...CONNECTED, boardResponding: false });
    expect(useConnectionStore.getState().status).toEqual({ ...CONNECTED, linkKind: "direct", boardResponding: false });

    useConnectionStore.setState({ status: DISCONNECTED });
    applyBoardState({ ...CONNECTED, boardResponding: true });
    expect(useConnectionStore.getState().status).toEqual(DISCONNECTED);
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

    it("the lost-link toast's 오류 해결 보기 opens the connection-lost item (T-16)", () => {
      useHelpStore.setState({ topicId: null, anchor: null, requestId: 0 });
      useConnectionStore.setState({ status: CONNECTED });

      useConnectionStore.getState().applyConnectionChanged(DISCONNECTED);
      useToastStore.getState().toasts[0].action?.onClick();

      expect(useHelpStore.getState()).toMatchObject({ topicId: "troubleshooting", anchor: "시리얼-연결-끊김" });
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
