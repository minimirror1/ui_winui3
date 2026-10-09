import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useConnectionEvents } from "./useConnectionEvents";
import { connectionInitialState, useConnectionStore } from "@/stores/connectionStore";
import { useToastStore } from "@/stores/toastStore";
import type { SerialConnectionStatus } from "@/ipc/SerialConnectionStatus";

let listenCallback: ((event: { payload: unknown }) => void) | undefined;
const unlisten = vi.fn();

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn((_event: string, callback: (event: { payload: unknown }) => void) => {
    listenCallback = callback;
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
    listenCallback = undefined;
    unlisten.mockClear();
    useConnectionStore.setState(connectionInitialState);
    useToastStore.setState({ toasts: [] });
  });

  it("applies a serial://connection-changed event onto the store and toasts on an unexpected drop", () => {
    useConnectionStore.setState({ status: CONNECTED });
    renderHook(() => useConnectionEvents());

    expect(listenCallback).toBeDefined();
    act(() => {
      listenCallback?.({ payload: DISCONNECTED });
    });

    expect(useConnectionStore.getState().status).toEqual(DISCONNECTED);
    expect(useToastStore.getState().toasts).toHaveLength(1);
  });

  it("calls the Tauri unlisten handle once unmounted", async () => {
    const { unmount } = renderHook(() => useConnectionEvents());
    await act(async () => {
      await Promise.resolve();
    });

    unmount();
    await act(async () => {
      await Promise.resolve();
    });

    expect(unlisten).toHaveBeenCalledTimes(1);
  });
});
