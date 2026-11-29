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

  it("still stacks repeated auto-dismissing toasts", () => {
    const { show } = useToastStore.getState();
    show("saved", { variant: "success" });
    show("saved", { variant: "success" });
    expect(useToastStore.getState().toasts).toHaveLength(2);
  });
});
