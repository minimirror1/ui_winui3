import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import { useToastStore } from "@/stores/toastStore";
import {
  apiKeyGetPresence,
  apiKeySet,
  backendCreateStore,
  backendSaveSettings,
  backendTasksSetAllowed,
} from "./backend";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const invokeMock = vi.mocked(tauriInvoke);

describe("ipc/backend — Phase 18 toast routing", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    useToastStore.setState({ toasts: [] });
  });

  it("toasts a rejected backendSaveSettings", async () => {
    invokeMock.mockRejectedValue(new Error("save failed"));

    await expect(
      backendSaveSettings({
        isSyncEnabled: true,
        baseUrl: "",
        bearerToken: "",
        storeId: "",
        storeName: "",
        storeCountryCode: "",
        pcId: "",
        pcName: "",
        softwareVersion: "",
        deviceObjectMappings: [],
        serverObjects: [],
        syncIntervalSeconds: 5,
      }),
    ).rejects.toThrow("save failed");

    expect(useToastStore.getState().toasts).toEqual([
      expect.objectContaining({ message: "save failed" }),
    ]);
  });

  it("toasts a rejected apiKeySet", async () => {
    invokeMock.mockRejectedValue(new Error("keyring unavailable"));

    await expect(apiKeySet("abc")).rejects.toThrow("keyring unavailable");

    expect(useToastStore.getState().toasts).toEqual([
      expect.objectContaining({ message: "keyring unavailable" }),
    ]);
  });

  it("toasts a rejected backendCreateStore (registration wizard mutation)", async () => {
    invokeMock.mockRejectedValue(new Error("create store failed"));

    await expect(
      backendCreateStore({
        storeName: "s",
        countryCode: "KR",
        address: "",
        latitude: 0,
        longitude: 0,
        timezone: "",
        operateTimes: [],
      }),
    ).rejects.toThrow("create store failed");

    expect(useToastStore.getState().toasts).toEqual([
      expect.objectContaining({ message: "create store failed" }),
    ]);
  });

  it("stays silent on a rejected apiKeyGetPresence — boot presence read", async () => {
    invokeMock.mockRejectedValue(new Error("no Tauri runtime"));

    await expect(apiKeyGetPresence()).rejects.toThrow("no Tauri runtime");

    expect(useToastStore.getState().toasts).toHaveLength(0);
  });

  it("stays silent on a rejected backendTasksSetAllowed — fires on every boot, not just a UI toggle", async () => {
    invokeMock.mockRejectedValue(new Error("http client build failed"));

    await expect(backendTasksSetAllowed(true)).rejects.toThrow("http client build failed");

    expect(useToastStore.getState().toasts).toHaveLength(0);
  });
});
