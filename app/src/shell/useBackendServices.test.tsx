import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { hasTauriBackend } from "@/ipc/app";
import { backendTasksSetAllowed } from "@/ipc/backend";
import { backendSettingsInitialState, useBackendSettingsStore } from "@/stores/backendSettingsStore";
import { useToastStore } from "@/stores/toastStore";
import { useBackendServices } from "./useBackendServices";

vi.mock("@/ipc/backend", () => ({
  backendTasksSetAllowed: vi.fn(),
}));

vi.mock("@/ipc/app", () => ({
  hasTauriBackend: vi.fn(),
}));

const setAllowed = vi.mocked(backendTasksSetAllowed);

describe("useBackendServices", () => {
  beforeEach(() => {
    setAllowed.mockReset();
    setAllowed.mockResolvedValue(2);
    useBackendSettingsStore.setState(backendSettingsInitialState);
  });

  it("does not start the backend services while the boot gate is closed", () => {
    renderHook(() => useBackendServices());

    expect(setAllowed).not.toHaveBeenCalled();
  });

  it("starts the backend services once the boot gate opens", async () => {
    const { rerender } = renderHook(() => useBackendServices());
    expect(setAllowed).not.toHaveBeenCalled();

    await act(async () => {
      useBackendSettingsStore.getState().setBackendTasksAllowed(true);
    });
    rerender();

    expect(setAllowed).toHaveBeenCalledTimes(1);
    expect(setAllowed).toHaveBeenCalledWith(true);
  });

  it("starts them straight away when a key was already present at boot", () => {
    useBackendSettingsStore.setState({ backendTasksAllowed: true });

    renderHook(() => useBackendServices());

    expect(setAllowed).toHaveBeenCalledWith(true);
  });

  it("asks only once while the gate stays open across re-renders", () => {
    useBackendSettingsStore.setState({ backendTasksAllowed: true });

    const { rerender } = renderHook(() => useBackendServices());
    rerender();
    rerender();

    expect(setAllowed).toHaveBeenCalledTimes(1);
  });

  describe("a rejected start", () => {
    beforeEach(() => {
      vi.useFakeTimers();
      vi.mocked(hasTauriBackend).mockReturnValue(true);
      setAllowed.mockRejectedValue("credential store error");
      useBackendSettingsStore.setState({ backendTasksAllowed: true });
      useToastStore.setState({ toasts: [] });
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

    it("retries a rejected start", async () => {
      setAllowed.mockRejectedValueOnce("busy").mockResolvedValue(3);
      renderHook(() => useBackendServices());

      await wait(4_999);
      expect(setAllowed).toHaveBeenCalledTimes(1);

      await wait(1);
      expect(setAllowed).toHaveBeenCalledTimes(2);

      await wait(80_000);
      expect(setAllowed).toHaveBeenCalledTimes(2);
      expect(useToastStore.getState().toasts).toEqual([]);
    });

    it("warns once after the last retry", async () => {
      renderHook(() => useBackendServices());

      await wait(5_000);
      await wait(15_000);
      await wait(59_999);
      expect(setAllowed).toHaveBeenCalledTimes(3);
      expect(useToastStore.getState().toasts).toEqual([]);

      await wait(1);
      await wait(600_000);
      expect(setAllowed).toHaveBeenCalledTimes(4);
      expect(useToastStore.getState().toasts).toEqual([
        expect.objectContaining({ variant: "warning", persistent: true, detail: "credential store error" }),
      ]);
    });

    it("stays quiet without Tauri", async () => {
      vi.mocked(hasTauriBackend).mockReturnValue(false);
      renderHook(() => useBackendServices());

      await wait(600_000);

      expect(setAllowed).toHaveBeenCalledTimes(1);
      expect(useToastStore.getState().toasts).toEqual([]);
    });

    it("drops the pending retry on unmount", async () => {
      const { unmount } = renderHook(() => useBackendServices());
      await wait(0);

      unmount();
      await wait(600_000);

      expect(setAllowed).toHaveBeenCalledTimes(1);
    });
  });
});
