import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import { Toaster } from "@/components/Toaster";
import { useHelpStore } from "@/stores/helpStore";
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

  it("pushes a toast for an unknown error (generic text, raw text as detail) and still rethrows — no silent catch", async () => {
    tauriInvokeMock.mockRejectedValue(new Error("device not found"));

    await expect(invoke("device_ping")).rejects.toThrow("device not found");

    expect(useToastStore.getState().toasts).toEqual([
      expect.objectContaining({
        message: "작업을 완료하지 못했습니다. 잠시 후 다시 시도해 보십시오.",
        detail: "device not found",
        variant: "error",
        persistent: true,
      }),
    ]);
  });

  it("stringifies a non-Error rejection instead of swallowing it", async () => {
    tauriInvokeMock.mockRejectedValue("boom");

    await expect(invoke("device_ping")).rejects.toBe("boom");

    expect(useToastStore.getState().toasts[0]).toMatchObject({ detail: "boom" });
  });

  it("toasts a raw serial failure in Korean and reveals the raw text only after opening 자세히", async () => {
    const raw = "failed to open serial port COM3: Access is denied.";
    tauriInvokeMock.mockRejectedValue(raw);
    render(<Toaster />);

    await act(async () => {
      await expect(invoke("serial_connect")).rejects.toBe(raw);
    });

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "COM3 포트를 열 수 없습니다. 다른 프로그램이 이 포트를 쓰고 있지 않은지 확인하고 다시 연결해 보십시오.",
    );
    expect(screen.queryByText(raw)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "자세히" }));
    expect(screen.getByText(raw)).toBeInTheDocument();
  });

  it("the toast's 오류 해결 보기 opens the item for the error's kind and dismisses the toast (T-16)", async () => {
    useHelpStore.setState({ topicId: null, anchor: null, requestId: 0 });
    tauriInvokeMock.mockRejectedValue("failed to open serial port COM3: The port is busy (os error 16)");
    render(<Toaster />);

    await act(async () => {
      await expect(invoke("serial_connect")).rejects.toBeDefined();
    });
    fireEvent.click(within(await screen.findByRole("alert")).getByRole("button", { name: "오류 해결 보기" }));

    expect(useHelpStore.getState()).toMatchObject({ topicId: "troubleshooting", anchor: "시리얼-포트-사용-중" });
    expect(useToastStore.getState().toasts).toHaveLength(0);
  });

  it("an unrecognised failure's toast action opens the general unknown-error item (T-16)", async () => {
    useHelpStore.setState({ topicId: null, anchor: null, requestId: 0 });
    tauriInvokeMock.mockRejectedValue(new Error("device not found"));

    await expect(invoke("device_ping")).rejects.toThrow();
    useToastStore.getState().toasts[0].action?.onClick();

    expect(useHelpStore.getState()).toMatchObject({ topicId: "troubleshooting", anchor: "일반-알-수-없음" });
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
