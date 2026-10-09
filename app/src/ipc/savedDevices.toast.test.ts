import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import { useToastStore } from "@/stores/toastStore";
import {
  savedDevicesClear,
  savedDevicesLoad,
  savedDevicesOpenFile,
  savedDevicesSave,
} from "./savedDevices";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const invokeMock = vi.mocked(tauriInvoke);

describe("ipc/savedDevices — toast routing", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    useToastStore.setState({ toasts: [] });
  });

  it("toasts a rejected savedDevicesSave", async () => {
    invokeMock.mockRejectedValue(new Error("저장 실패"));

    await expect(savedDevicesSave([])).rejects.toThrow("저장 실패");

    expect(useToastStore.getState().toasts).toEqual([
      expect.objectContaining({ message: "저장 실패" }),
    ]);
  });

  it("toasts a rejected savedDevicesClear", async () => {
    invokeMock.mockRejectedValue(new Error("삭제 실패"));

    await expect(savedDevicesClear()).rejects.toThrow("삭제 실패");

    expect(useToastStore.getState().toasts).toEqual([
      expect.objectContaining({ message: "삭제 실패" }),
    ]);
  });

  it("stays silent on a rejected savedDevicesLoad — the dashboard has its own loadError notice", async () => {
    invokeMock.mockRejectedValue(new Error("파일이 손상되었습니다"));

    await expect(savedDevicesLoad()).rejects.toThrow("파일이 손상되었습니다");

    expect(useToastStore.getState().toasts).toHaveLength(0);
  });

  it("toasts a rejected savedDevicesOpenFile", async () => {
    invokeMock.mockRejectedValue(new Error("열기 실패"));

    await expect(savedDevicesOpenFile()).rejects.toThrow("열기 실패");

    expect(useToastStore.getState().toasts).toEqual([
      expect.objectContaining({ message: "열기 실패" }),
    ]);
  });
});
