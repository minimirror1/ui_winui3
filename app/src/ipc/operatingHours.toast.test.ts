import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import { useToastStore } from "@/stores/toastStore";
import {
  opsCompareDevice,
  opsLoadFromServer,
  opsPushToServer,
  opsSendToDevice,
} from "./operatingHours";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const invokeMock = vi.mocked(tauriInvoke);

const DAYS = [{ dayOfWeek: "Mon", openMinutes: 540, closeMinutes: 1320 }];

describe("ipc/operatingHours — Phase 18 toast routing", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    useToastStore.setState({ toasts: [] });
  });

  it("toasts a rejected opsPushToServer", async () => {
    invokeMock.mockRejectedValue(new Error("server unreachable"));

    await expect(opsPushToServer(DAYS)).rejects.toThrow("server unreachable");

    expect(useToastStore.getState().toasts).toEqual([
      expect.objectContaining({ message: "server unreachable" }),
    ]);
  });

  it("toasts a rejected opsSendToDevice", async () => {
    invokeMock.mockRejectedValue(new Error("device write failed"));

    await expect(opsSendToDevice(1, DAYS)).rejects.toThrow("device write failed");

    expect(useToastStore.getState().toasts).toEqual([
      expect.objectContaining({ message: "device write failed" }),
    ]);
  });

  it("toasts a rejected opsCompareDevice", async () => {
    invokeMock.mockRejectedValue(new Error("compare failed"));

    await expect(opsCompareDevice(1, DAYS)).rejects.toThrow("compare failed");

    expect(useToastStore.getState().toasts).toEqual([
      expect.objectContaining({ message: "compare failed" }),
    ]);
  });

  it("stays silent on a rejected opsLoadFromServer — runs on page mount", async () => {
    invokeMock.mockRejectedValue(new Error("no Tauri runtime"));

    await expect(opsLoadFromServer()).rejects.toThrow("no Tauri runtime");

    expect(useToastStore.getState().toasts).toHaveLength(0);
  });
});
