import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import { useToastStore } from "@/stores/toastStore";
import {
  getAppSettings,
  setLastPortAutoConnect,
  settingsOpenFile,
  setVirtualMode,
  timeSyncNow,
} from "./settings";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const invokeMock = vi.mocked(tauriInvoke);

describe("ipc/settings — Phase 18 toast routing (sibling mutations to settingsPatch)", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    useToastStore.setState({ toasts: [] });
  });

  it("toasts a rejected setVirtualMode", async () => {
    invokeMock.mockRejectedValue(new Error("toggle failed"));

    await expect(setVirtualMode(true)).rejects.toThrow("toggle failed");

    expect(useToastStore.getState().toasts).toEqual([
      expect.objectContaining({ message: "toggle failed" }),
    ]);
  });

  it("toasts a rejected setLastPortAutoConnect", async () => {
    invokeMock.mockRejectedValue(new Error("toggle failed"));

    await expect(setLastPortAutoConnect(true)).rejects.toThrow("toggle failed");

    expect(useToastStore.getState().toasts).toEqual([
      expect.objectContaining({ message: "toggle failed" }),
    ]);
  });

  it("toasts a rejected timeSyncNow", async () => {
    invokeMock.mockRejectedValue(new Error("sync failed"));

    await expect(timeSyncNow()).rejects.toThrow("sync failed");

    expect(useToastStore.getState().toasts).toEqual([
      expect.objectContaining({ message: "sync failed" }),
    ]);
  });

  it("toasts a rejected settingsOpenFile", async () => {
    invokeMock.mockRejectedValue(new Error("open failed"));

    await expect(settingsOpenFile()).rejects.toThrow("open failed");

    expect(useToastStore.getState().toasts).toEqual([
      expect.objectContaining({ message: "open failed" }),
    ]);
  });

  it("stays silent on a rejected getAppSettings — boot read", async () => {
    invokeMock.mockRejectedValue(new Error("no Tauri runtime"));

    await expect(getAppSettings()).rejects.toThrow("no Tauri runtime");

    expect(useToastStore.getState().toasts).toHaveLength(0);
  });
});
