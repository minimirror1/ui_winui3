import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { getUpdaterStatus, onUpdaterProgress, onUpdaterStatus } from "@/ipc/updater";
import { updaterInitialState, useUpdaterStore } from "@/stores/updaterStore";
import { makeUpdaterStatus } from "@/test/fixtures";
import { useUpdaterEvents } from "./useUpdaterEvents";

vi.mock("@/ipc/updater", () => ({
  getUpdaterStatus: vi.fn(),
  onUpdaterStatus: vi.fn(),
  onUpdaterProgress: vi.fn(),
  updaterCheckNow: vi.fn(),
  updaterInstallNow: vi.fn(),
}));

const unlisten = vi.fn();
let emitStatus: ((status: ReturnType<typeof makeUpdaterStatus>) => void) | undefined;

describe("useUpdaterEvents", () => {
  beforeEach(() => {
    unlisten.mockReset();
    emitStatus = undefined;
    useUpdaterStore.setState(updaterInitialState);
    vi.mocked(getUpdaterStatus).mockReset().mockResolvedValue(makeUpdaterStatus({ state: "upToDate" }));
    vi.mocked(onUpdaterStatus)
      .mockReset()
      .mockImplementation((handler) => {
        emitStatus = handler;
        return Promise.resolve(unlisten);
      });
    vi.mocked(onUpdaterProgress).mockReset().mockResolvedValue(unlisten);
  });

  it("loads the updater status into the store and follows its events", async () => {
    renderHook(() => useUpdaterEvents());
    await act(async () => {
      await Promise.resolve();
    });
    expect(useUpdaterStore.getState().status?.state).toBe("upToDate");

    act(() => emitStatus?.(makeUpdaterStatus({ state: "checking" })));

    expect(useUpdaterStore.getState().status?.state).toBe("checking");
  });

  it("calls both Tauri unlisten handles once unmounted", async () => {
    const { unmount } = renderHook(() => useUpdaterEvents());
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
