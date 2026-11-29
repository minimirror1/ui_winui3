import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import { useToastStore } from "@/stores/toastStore";
import { invoke } from "./invoke";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const tauriInvokeMock = vi.mocked(tauriInvoke);

describe("ipc/invoke — toast-surfacing wrapper", () => {
  beforeEach(() => {
    tauriInvokeMock.mockReset();
    useToastStore.setState({ toasts: [] });
  });

  it("resolves untouched on success and raises no toast", async () => {
    tauriInvokeMock.mockResolvedValue({ ok: true });

    const result = await invoke("some_command", { a: 1 });

    expect(result).toEqual({ ok: true });
    expect(tauriInvokeMock).toHaveBeenCalledWith("some_command", { a: 1 }, undefined);
    expect(useToastStore.getState().toasts).toHaveLength(0);
  });

  it("pushes a toast with the error message and still rethrows — no silent catch", async () => {
    tauriInvokeMock.mockRejectedValue(new Error("device not found"));

    await expect(invoke("device_ping")).rejects.toThrow("device not found");

    expect(useToastStore.getState().toasts).toEqual([
      expect.objectContaining({ message: "device not found", variant: "error", persistent: true }),
    ]);
  });

  it("stringifies a non-Error rejection instead of swallowing it", async () => {
    tauriInvokeMock.mockRejectedValue("boom");

    await expect(invoke("device_ping")).rejects.toBe("boom");

    expect(useToastStore.getState().toasts[0]).toMatchObject({ message: "boom" });
  });

  it("localizes a known raw backend error instead of toasting it in raw English", async () => {
    tauriInvokeMock.mockRejectedValue(new Error("Connection test already running."));

    await expect(invoke("backend_connection_test")).rejects.toThrow(
      "Connection test already running.",
    );

    expect(useToastStore.getState().toasts).toEqual([
      expect.objectContaining({ message: "연결 테스트가 이미 진행 중입니다" }),
    ]);
  });

  it("localizes the host's refusal to write an incomplete operating-hours week", async () => {
    tauriInvokeMock.mockRejectedValue(new Error("Operating hours must cover all seven days."));

    await expect(invoke("ops_send_to_device")).rejects.toThrow(
      "Operating hours must cover all seven days.",
    );

    expect(useToastStore.getState().toasts).toEqual([
      expect.objectContaining({ message: "운영시간은 월~일 7일이 모두 있어야 장치로 보낼 수 있습니다." }),
    ]);
  });

  it("localizes the host's refusal to write invalid hours, naming the days", async () => {
    const raw =
      "Operating hours must open before they close, between 00:00 and 23:59, on every open day. Invalid: TUE, SAT";
    tauriInvokeMock.mockRejectedValue(new Error(raw));

    await expect(invoke("ops_send_to_device")).rejects.toThrow(raw);

    expect(useToastStore.getState().toasts).toEqual([
      expect.objectContaining({
        message:
          "화, 토: 여는 시간이 닫는 시간보다 빨라야 하고, 두 시간 모두 00:00~23:59 사이여야 합니다. 자정을 넘기는 영업시간은 보낼 수 없습니다.",
      }),
    ]);
  });
});
