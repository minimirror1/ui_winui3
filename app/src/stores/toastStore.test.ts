import { beforeEach, describe, expect, it } from "vitest";
import { useToastStore } from "./toastStore";

describe("stores/toastStore", () => {
  beforeEach(() => {
    useToastStore.setState({ toasts: [] });
  });

  it("defaults a bare show(message) to a non-persistent info toast", () => {
    useToastStore.getState().show("hello");
    expect(useToastStore.getState().toasts).toEqual([
      expect.objectContaining({ message: "hello", variant: "info", persistent: false }),
    ]);
  });

  it("makes errors persistent by default, overridable either way", () => {
    const { show } = useToastStore.getState();
    show("sticky", { variant: "error" });
    show("not sticky", { variant: "error", persistent: false });
    show("kept warning", { variant: "warning", persistent: true });

    expect(useToastStore.getState().toasts.map((t) => [t.message, t.persistent])).toEqual([
      ["sticky", true],
      ["not sticky", false],
      ["kept warning", true],
    ]);
  });

  it("does not stack an identical persistent toast that is already showing", () => {
    const { show } = useToastStore.getState();
    const first = show("device not found", { variant: "error" });
    const second = show("device not found", { variant: "error" });

    expect(second).toBe(first);
    expect(useToastStore.getState().toasts).toHaveLength(1);

    useToastStore.getState().dismiss(first);
    show("device not found", { variant: "error" });
    expect(useToastStore.getState().toasts).toHaveLength(1);
  });

  it("keeps a detail that differs from the message and drops one that repeats it", () => {
    const { show } = useToastStore.getState();
    show("포트를 열 수 없습니다", { variant: "error", detail: "failed to open serial port COM3: Access is denied." });
    show("same", { variant: "error", detail: "same" });

    expect(useToastStore.getState().toasts.map((t) => t.detail)).toEqual([
      "failed to open serial port COM3: Access is denied.",
      undefined,
    ]);
  });

  it("still de-duplicates a sticky toast by message + variant when it carries a detail", () => {
    const { show } = useToastStore.getState();
    const first = show("장치가 응답하지 않습니다", { variant: "error", detail: "No response from device." });
    const second = show("장치가 응답하지 않습니다", { variant: "error", detail: "No response from device." });

    expect(second).toBe(first);
    expect(useToastStore.getState().toasts).toHaveLength(1);
  });

  it("keeps two sticky toasts that share a friendly message but differ in detail", () => {
    const { show } = useToastStore.getState();
    show("작업을 완료하지 못했습니다", { variant: "error", detail: "check failed" });
    show("작업을 완료하지 못했습니다", { variant: "error", detail: "install failed" });

    expect(useToastStore.getState().toasts.map((t) => t.detail)).toEqual(["check failed", "install failed"]);
  });

  it("still stacks repeated auto-dismissing toasts", () => {
    const { show } = useToastStore.getState();
    show("saved", { variant: "success" });
    show("saved", { variant: "success" });
    expect(useToastStore.getState().toasts).toHaveLength(2);
  });
});
