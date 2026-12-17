import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { useHelpStore } from "@/stores/helpStore";
import { useToastStore } from "@/stores/toastStore";
import { useGlobalErrorHooks } from "./useGlobalErrorHooks";

function dispatchRejection(reason: unknown): void {
  const event = new Event("unhandledrejection") as PromiseRejectionEvent;
  Object.defineProperty(event, "reason", { value: reason });
  window.dispatchEvent(event);
}

describe("shell — useGlobalErrorHooks", () => {
  beforeEach(() => {
    useToastStore.setState({ toasts: [] });
  });

  it("logs and toasts a window error", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    renderHook(() => useGlobalErrorHooks());

    window.dispatchEvent(new ErrorEvent("error", { message: "boom", error: new Error("boom") }));

    expect(consoleError).toHaveBeenCalledWith("Unhandled window error", expect.any(Error));
    expect(useToastStore.getState().toasts).toHaveLength(1);
    expect(useToastStore.getState().toasts[0].message).toBe("예기치 않은 오류가 발생했습니다");

    consoleError.mockRestore();
  });

  it("the toast's 오류 해결 보기 action opens the general unknown-error item (T-16)", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    useHelpStore.setState({ topicId: null, anchor: null, requestId: 0 });
    renderHook(() => useGlobalErrorHooks());

    window.dispatchEvent(new ErrorEvent("error", { message: "kaboom", error: new Error("kaboom") }));
    const action = useToastStore.getState().toasts[0].action;
    expect(action?.label).toBe("오류 해결 보기");
    action?.onClick();

    expect(useHelpStore.getState()).toMatchObject({ topicId: "troubleshooting", anchor: "일반-알-수-없음" });
    consoleError.mockRestore();
  });

  it("logs and toasts an unhandled promise rejection", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    renderHook(() => useGlobalErrorHooks());

    dispatchRejection(new Error("rejected"));

    expect(consoleError).toHaveBeenCalledWith("Unhandled promise rejection", expect.any(Error));
    expect(useToastStore.getState().toasts).toHaveLength(1);

    consoleError.mockRestore();
  });

  it("collapses repeated identical errors within the collapse window", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    renderHook(() => useGlobalErrorHooks());

    window.dispatchEvent(new ErrorEvent("error", { message: "boom", error: new Error("boom") }));
    window.dispatchEvent(new ErrorEvent("error", { message: "boom", error: new Error("boom") }));

    expect(consoleError).toHaveBeenCalledTimes(1);
    expect(useToastStore.getState().toasts).toHaveLength(1);

    consoleError.mockRestore();
  });

  it("ignores events with no message", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    renderHook(() => useGlobalErrorHooks());

    window.dispatchEvent(new ErrorEvent("error", { message: "" }));
    dispatchRejection(undefined);

    expect(consoleError).not.toHaveBeenCalled();
    expect(useToastStore.getState().toasts).toHaveLength(0);

    consoleError.mockRestore();
  });

  it("removes its listeners on unmount so later errors are not reported", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const { unmount } = renderHook(() => useGlobalErrorHooks());
    unmount();

    window.dispatchEvent(new ErrorEvent("error", { message: "after unmount" }));
    dispatchRejection(new Error("after unmount"));

    expect(consoleError).not.toHaveBeenCalled();
    expect(useToastStore.getState().toasts).toHaveLength(0);

    consoleError.mockRestore();
  });
});
