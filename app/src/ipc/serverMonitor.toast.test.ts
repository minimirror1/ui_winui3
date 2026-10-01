import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import { useToastStore } from "@/stores/toastStore";
import { trafficBackendClearCounts, trafficBackendDemoRecord, trafficBackendSnapshot } from "./serverMonitor";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const invokeMock = vi.mocked(tauriInvoke);

describe("ipc/serverMonitor — Phase 18 toast routing", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    useToastStore.setState({ toasts: [] });
  });

  it("toasts a rejected trafficBackendClearCounts", async () => {
    invokeMock.mockRejectedValue(new Error("clear failed"));

    await expect(trafficBackendClearCounts()).rejects.toThrow("clear failed");

    expect(useToastStore.getState().toasts).toEqual([
      expect.objectContaining({ message: "clear failed" }),
    ]);
  });

  it("toasts a rejected trafficBackendDemoRecord", async () => {
    invokeMock.mockRejectedValue(new Error("demo record failed"));

    await expect(trafficBackendDemoRecord()).rejects.toThrow("demo record failed");

    expect(useToastStore.getState().toasts).toEqual([
      expect.objectContaining({ message: "demo record failed" }),
    ]);
  });

  it("stays silent on a rejected trafficBackendSnapshot — mount/poll read", async () => {
    invokeMock.mockRejectedValue(new Error("no Tauri runtime"));

    await expect(trafficBackendSnapshot()).rejects.toThrow("no Tauri runtime");

    expect(useToastStore.getState().toasts).toHaveLength(0);
  });
});
