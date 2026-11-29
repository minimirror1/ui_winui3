import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { listen, type EventCallback, type UnlistenFn } from "@tauri-apps/api/event";
import { useTauriEvent } from "./useTauriEvent";

vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

const listenMock = vi.mocked(listen);

/** A `listen()` that resolves only when the test says so, capturing the callback. */
function deferredListen() {
  let callback: EventCallback<unknown> | undefined;
  let resolve!: (fn: UnlistenFn) => void;
  listenMock.mockImplementation((_name, cb) => {
    callback = cb as EventCallback<unknown>;
    return new Promise<UnlistenFn>((r) => {
      resolve = r;
    });
  });
  return {
    emit: (payload: unknown) => callback?.({ event: "test://event", id: 1, payload }),
    resolve: (fn: UnlistenFn) => resolve(fn),
  };
}

const flush = () => act(async () => {});

describe("useTauriEvent", () => {
  beforeEach(() => {
    listenMock.mockReset();
  });

  it("passes the payload and the event to the handler", async () => {
    const tauri = deferredListen();
    const handler = vi.fn();
    renderHook(() => useTauriEvent<{ n: number }>("test://event", handler));
    tauri.resolve(vi.fn());
    await flush();

    tauri.emit({ n: 7 });

    expect(listenMock).toHaveBeenCalledWith("test://event", expect.any(Function));
    expect(handler).toHaveBeenCalledWith({ n: 7 }, expect.objectContaining({ payload: { n: 7 } }));
  });

  it("calls the latest handler after a rerender without subscribing again", async () => {
    const tauri = deferredListen();
    const first = vi.fn();
    const second = vi.fn();
    const { rerender } = renderHook(({ handler }) => useTauriEvent("test://event", handler), {
      initialProps: { handler: first },
    });
    tauri.resolve(vi.fn());
    await flush();

    rerender({ handler: second });
    tauri.emit("x");

    expect(listenMock).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledWith("x", expect.anything());
  });

  it("unlistens once listen() resolves when unmounted before that", async () => {
    const tauri = deferredListen();
    const unlisten = vi.fn();
    const { unmount } = renderHook(() => useTauriEvent("test://event", vi.fn()));

    unmount();
    await flush();
    expect(unlisten).not.toHaveBeenCalled();

    tauri.resolve(unlisten);
    await flush();
    expect(unlisten).toHaveBeenCalledTimes(1);
  });

  it("does not subscribe while enabled is false, and subscribes once it turns true", async () => {
    const tauri = deferredListen();
    const unlisten = vi.fn();
    const { rerender } = renderHook(
      ({ enabled }) => useTauriEvent("test://event", vi.fn(), { enabled }),
      { initialProps: { enabled: false } },
    );
    expect(listenMock).not.toHaveBeenCalled();

    rerender({ enabled: true });
    expect(listenMock).toHaveBeenCalledTimes(1);
    tauri.resolve(unlisten);
    await flush();

    rerender({ enabled: false });
    await flush();
    expect(unlisten).toHaveBeenCalledTimes(1);
  });

  it("swallows a listen() rejection (no Tauri backend) and still unmounts cleanly", async () => {
    listenMock.mockRejectedValue(new Error("no tauri"));
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      const { unmount } = renderHook(() => useTauriEvent("test://event", vi.fn()));
      await flush();
      expect(() => unmount()).not.toThrow();
      await flush();
      await new Promise((r) => setTimeout(r, 0));
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });
});
