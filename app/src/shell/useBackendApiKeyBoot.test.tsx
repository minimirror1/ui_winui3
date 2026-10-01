import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { apiKeyGetPresence } from "@/ipc/backend";
import { backendSettingsInitialState, useBackendSettingsStore } from "@/stores/backendSettingsStore";
import { useBackendApiKeyBoot } from "./useBackendApiKeyBoot";

vi.mock("@/ipc/backend", () => ({
  apiKeyGetPresence: vi.fn(),
}));

const getPresence = vi.mocked(apiKeyGetPresence);

describe("useBackendApiKeyBoot", () => {
  beforeEach(() => {
    getPresence.mockReset();
    useBackendSettingsStore.setState(backendSettingsInitialState);
  });

  it("shows the prompt and leaves the backend-tasks gate closed when no key is present", async () => {
    getPresence.mockResolvedValue(false);

    const { result } = renderHook(() => useBackendApiKeyBoot());
    await act(async () => {
      await Promise.resolve();
    });

    expect(result.current.promptOpen).toBe(true);
    expect(useBackendSettingsStore.getState().backendTasksAllowed).toBe(false);
  });

  it("skips the prompt and opens the backend-tasks gate when a key is already present", async () => {
    getPresence.mockResolvedValue(true);

    const { result } = renderHook(() => useBackendApiKeyBoot());
    await act(async () => {
      await Promise.resolve();
    });

    expect(result.current.promptOpen).toBe(false);
    expect(useBackendSettingsStore.getState().backendTasksAllowed).toBe(true);
  });

  it("dismiss closes the prompt without opening the gate", async () => {
    getPresence.mockResolvedValue(false);

    const { result } = renderHook(() => useBackendApiKeyBoot());
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current.promptOpen).toBe(true);

    act(() => {
      result.current.dismiss();
    });

    expect(result.current.promptOpen).toBe(false);
    expect(useBackendSettingsStore.getState().backendTasksAllowed).toBe(false);
  });

  it("leaves the gate closed when there is no Tauri backend to answer the presence check", async () => {
    getPresence.mockRejectedValue(new Error("no tauri backend"));

    const { result } = renderHook(() => useBackendApiKeyBoot());
    await act(async () => {
      await Promise.resolve();
    });

    expect(result.current.promptOpen).toBe(false);
    expect(useBackendSettingsStore.getState().backendTasksAllowed).toBe(false);
  });
});
