import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { backendTasksSetAllowed } from "@/ipc/backend";
import { backendSettingsInitialState, useBackendSettingsStore } from "@/stores/backendSettingsStore";
import { useBackendServices } from "./useBackendServices";

vi.mock("@/ipc/backend", () => ({
  backendTasksSetAllowed: vi.fn(),
}));

const setAllowed = vi.mocked(backendTasksSetAllowed);

describe("useBackendServices", () => {
  beforeEach(() => {
    setAllowed.mockReset();
    setAllowed.mockResolvedValue(3);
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

  it("swallows a rejected start — no Tauri backend in tests or web preview", async () => {
    setAllowed.mockRejectedValue(new Error("no tauri backend"));
    useBackendSettingsStore.setState({ backendTasksAllowed: true });

    renderHook(() => useBackendServices());
    await act(async () => {
      await Promise.resolve();
    });

    expect(setAllowed).toHaveBeenCalledWith(true);
  });
});
