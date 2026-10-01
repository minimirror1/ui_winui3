import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import { useToastStore } from "@/stores/toastStore";
import { listSerialPorts, serialConnect, serialDisconnect } from "./serial";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const invokeMock = vi.mocked(tauriInvoke);

describe("ipc/serial — Phase 18 toast routing", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    useToastStore.setState({ toasts: [] });
  });

  it("toasts a rejected serialConnect", async () => {
    invokeMock.mockRejectedValue(new Error("port busy"));

    await expect(
      serialConnect({ port: "COM1", baudRate: 115_200, virtualMode: false }),
    ).rejects.toThrow("port busy");

    expect(useToastStore.getState().toasts).toEqual([
      expect.objectContaining({ message: "port busy" }),
    ]);
  });

  it("toasts a rejected serialDisconnect", async () => {
    invokeMock.mockRejectedValue(new Error("not connected"));

    await expect(serialDisconnect()).rejects.toThrow("not connected");

    expect(useToastStore.getState().toasts).toEqual([
      expect.objectContaining({ message: "not connected" }),
    ]);
  });

  it("stays silent on a rejected listSerialPorts — boot/refresh read", async () => {
    invokeMock.mockRejectedValue(new Error("no Tauri runtime"));

    await expect(listSerialPorts()).rejects.toThrow("no Tauri runtime");

    expect(useToastStore.getState().toasts).toHaveLength(0);
  });
});
