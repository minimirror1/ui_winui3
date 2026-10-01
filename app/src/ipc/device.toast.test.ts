import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import { useToastStore } from "@/stores/toastStore";
import {
  deviceGetMotors,
  deviceMotionCtrl,
  deviceMoveMotor,
  devicePing,
  devicePowerCtrl,
  deviceScan,
} from "./device";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const invokeMock = vi.mocked(tauriInvoke);

describe("ipc/device — Phase 18 toast routing", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    useToastStore.setState({ toasts: [] });
  });

  it("toasts a rejected devicePing (user-triggered, not a poller)", async () => {
    invokeMock.mockRejectedValue(new Error("device unreachable"));

    await expect(devicePing(1)).rejects.toThrow("device unreachable");

    expect(useToastStore.getState().toasts).toEqual([
      expect.objectContaining({ message: "device unreachable" }),
    ]);
  });

  it("toasts a rejected deviceScan (user-triggered via the Start Scan button)", async () => {
    invokeMock.mockRejectedValue(new Error("no port connected"));

    await expect(deviceScan(1, 10)).rejects.toThrow("no port connected");

    expect(useToastStore.getState().toasts).toEqual([
      expect.objectContaining({ message: "no port connected" }),
    ]);
  });

  it("toasts a rejected deviceMotionCtrl command", async () => {
    invokeMock.mockRejectedValue(new Error("motion ctrl refused"));

    await expect(deviceMotionCtrl(1, "Play")).rejects.toThrow("motion ctrl refused");

    expect(useToastStore.getState().toasts).toEqual([
      expect.objectContaining({ message: "motion ctrl refused" }),
    ]);
  });

  it("toasts a rejected deviceMoveMotor command", async () => {
    invokeMock.mockRejectedValue(new Error("move failed"));

    await expect(deviceMoveMotor(1, 2, 90)).rejects.toThrow("move failed");

    expect(useToastStore.getState().toasts).toEqual([
      expect.objectContaining({ message: "move failed" }),
    ]);
  });

  it("toasts a rejected devicePowerCtrl command", async () => {
    invokeMock.mockRejectedValue(new Error("power ctrl refused"));

    await expect(devicePowerCtrl(1, "On")).rejects.toThrow("power ctrl refused");

    expect(useToastStore.getState().toasts).toEqual([
      expect.objectContaining({ message: "power ctrl refused" }),
    ]);
  });

  it("stays silent on a rejected deviceGetMotors — periodic refresh read", async () => {
    invokeMock.mockRejectedValue(new Error("motors unavailable"));

    await expect(deviceGetMotors(1)).rejects.toThrow("motors unavailable");

    expect(useToastStore.getState().toasts).toHaveLength(0);
  });
});
