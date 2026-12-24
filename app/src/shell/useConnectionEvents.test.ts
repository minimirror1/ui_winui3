import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useConnectionEvents } from "./useConnectionEvents";
import { connectionInitialState, useConnectionStore } from "@/stores/connectionStore";
import { useToastStore } from "@/stores/toastStore";
import type { SerialConnectionStatus } from "@/ipc/SerialConnectionStatus";

const listeners = new Map<string, (event: { payload: unknown }) => void>();
const unlisten = vi.fn();

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn((event: string, callback: (event: { payload: unknown }) => void) => {
    listeners.set(event, callback);
    return Promise.resolve(unlisten);
  }),
}));

const CONNECTED: SerialConnectionStatus = {
  connected: true,
  port: "COM3",
  baudRate: 115_200,
  virtualMode: false,
};
const DISCONNECTED: SerialConnectionStatus = {
  connected: false,
  port: null,
  baudRate: null,
  virtualMode: false,
};

describe("useConnectionEvents", () => {
  beforeEach(() => {
    listeners.clear();
    unlisten.mockClear();
    useConnectionStore.setState(connectionInitialState);
    useToastStore.setState({ toasts: [] });
  });

  it("applies a serial://connection-changed event onto the store and toasts on an unexpected drop", () => {
    useConnectionStore.setState({ status: CONNECTED });
    renderHook(() => useConnectionEvents());

    expect(listeners.has("serial://connection-changed")).toBe(true);
    act(() => {
      listeners.get("serial://connection-changed")?.({ payload: DISCONNECTED });
    });

    expect(useConnectionStore.getState().status).toEqual(DISCONNECTED);
    expect(useToastStore.getState().toasts).toHaveLength(1);
  });

  it("applies serial://board-state to the open port without touching the rest of the status", () => {
    useConnectionStore.setState({ status: { ...CONNECTED, linkKind: "direct" } });
    renderHook(() => useConnectionEvents());

    act(() => {
      listeners.get("serial://board-state")?.({ payload: { ...CONNECTED, boardResponding: false } });
    });

    expect(useConnectionStore.getState().status).toEqual({
      ...CONNECTED,
      linkKind: "direct",
      boardResponding: false,
    });
    expect(useToastStore.getState().toasts).toHaveLength(0);
  });

  it("calls both Tauri unlisten handles once unmounted", async () => {
    const { unmount } = renderHook(() => useConnectionEvents());
    await act(async () => {
      await Promise.resolve();
    });

    unmount();
    await act(async () => {
      await Promise.resolve();
    });

    expect(unlisten).toHaveBeenCalledTimes(2);
  });
});
