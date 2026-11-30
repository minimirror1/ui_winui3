import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { useToastStore, type ToastOptions } from "@/stores/toastStore";
import { COLLAPSED_DISMISS_MS, Toaster } from "./Toaster";

function show(message: string, options?: ToastOptions) {
  act(() => {
    useToastStore.getState().show(message, options);
  });
}

function advance(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

describe("components — Toaster", () => {
  beforeEach(() => {
    useToastStore.setState({ toasts: [] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("renders nothing when the queue is empty", () => {
    render(<Toaster />);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("shows a pushed toast and lets the user dismiss it with the Korean-named close button", () => {
    render(<Toaster />);
    show("settings save failed");
    expect(screen.getByText("settings save failed")).toBeInTheDocument();

    const close = screen.getByRole("button", { name: "알림 닫기" });
    expect(close).toHaveAttribute("type", "button");
    expect(close).toHaveClass("h-6", "w-6");
    fireEvent.click(close);
    expect(screen.queryByText("settings save failed")).not.toBeInTheDocument();
  });

  it("uses role=alert for errors and role=status for info/success/warning, with the severity as text", () => {
    render(<Toaster />);
    show("plain info");
    show("saved", { variant: "success" });
    show("check this", { variant: "warning" });
    show("it broke", { variant: "error" });

    expect(screen.getByRole("alert")).toHaveTextContent("오류: it broke");
    const statuses = screen.getAllByRole("status");
    // The info and success toasts have newer ones behind them, so they fold into "+2" (t19-c17b).
    expect(statuses.map((el) => el.textContent)).toEqual(["경고: check this"]);
    expect(screen.getByText("+2개 더 있어요")).toBeInTheDocument();
  });

  it("auto-dismisses an info toast after 5 seconds", () => {
    vi.useFakeTimers();
    render(<Toaster />);
    show("auto dismiss me");

    advance(4999);
    expect(screen.getByText("auto dismiss me")).toBeInTheDocument();
    advance(1);
    expect(screen.queryByText("auto dismiss me")).not.toBeInTheDocument();
  });

  it("gives a warning 8 seconds", () => {
    vi.useFakeTimers();
    render(<Toaster />);
    show("look at this", { variant: "warning" });

    advance(7999);
    expect(screen.getByText("look at this")).toBeInTheDocument();
    advance(1);
    expect(screen.queryByText("look at this")).not.toBeInTheDocument();
  });

  it("keeps an error toast past 10 seconds until the user dismisses it", () => {
    vi.useFakeTimers();
    render(<Toaster />);
    show("device not found", { variant: "error" });

    advance(10_000);
    expect(screen.getByRole("alert")).toHaveTextContent("device not found");

    fireEvent.click(screen.getByRole("button", { name: "알림 닫기" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("honours a per-toast durationMs instead of the variant default", () => {
    vi.useFakeTimers();
    render(<Toaster />);
    show("cleared — undo?", { variant: "success", durationMs: 10_000 });

    advance(9999);
    expect(screen.getByText("cleared — undo?")).toBeInTheDocument();
    advance(1);
    expect(screen.queryByText("cleared — undo?")).not.toBeInTheDocument();
  });

  it("keeps an explicitly persistent toast past the auto-dismiss delay", () => {
    vi.useFakeTimers();
    render(<Toaster />);
    show("settings were reset", { variant: "warning", persistent: true });

    advance(60_000);
    expect(screen.getByText("settings were reset")).toBeInTheDocument();
  });

  it("pauses the countdown while hovered and resumes with the remaining time after", () => {
    vi.useFakeTimers();
    render(<Toaster />);
    show("hover me");
    const toast = screen.getByRole("status");

    advance(3000);
    fireEvent.mouseEnter(toast);
    advance(30_000);
    expect(screen.getByText("hover me")).toBeInTheDocument();

    fireEvent.mouseLeave(toast);
    advance(1999);
    expect(screen.getByText("hover me")).toBeInTheDocument();
    advance(1);
    expect(screen.queryByText("hover me")).not.toBeInTheDocument();
  });

  it("pauses the countdown while focus is inside the toast", () => {
    vi.useFakeTimers();
    render(<Toaster />);
    show("focus me");
    const close = screen.getByRole("button", { name: "알림 닫기" });

    act(() => close.focus());
    advance(30_000);
    expect(screen.getByText("focus me")).toBeInTheDocument();

    act(() => close.blur());
    advance(5000);
    expect(screen.queryByText("focus me")).not.toBeInTheDocument();
  });

  it("folds the raw detail under a 자세히 disclosure, shown only once opened", () => {
    render(<Toaster />);
    show("COM3 포트를 열 수 없어요.", {
      variant: "error",
      detail: "failed to open serial port COM3: Access is denied.",
    });

    expect(screen.queryByText("failed to open serial port COM3: Access is denied.")).not.toBeInTheDocument();
    const details = screen.getByRole("button", { name: "자세히" });
    expect(details).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(details);

    expect(details).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("failed to open serial port COM3: Access is denied.")).toBeInTheDocument();
  });

  it("shows no 자세히 disclosure without a detail", () => {
    render(<Toaster />);
    show("it broke", { variant: "error" });
    expect(screen.queryByRole("button", { name: "자세히" })).not.toBeInTheDocument();
  });

  it("runs the action and dismisses the toast when the action button is clicked", () => {
    render(<Toaster />);
    const onClick = vi.fn();
    show("upload failed", { variant: "error", action: { label: "다시 시도", onClick } });

    fireEvent.click(screen.getByRole("button", { name: "다시 시도" }));

    expect(onClick).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("upload failed")).not.toBeInTheDocument();
  });
});

describe("components — Toaster stacking (t19-c15b)", () => {
  beforeEach(() => {
    useToastStore.setState({ toasts: [] });
  });

  it("sits bottom right above the pinned bars, newest nearest the corner, at most two below xl with a +N line (t19-c17b)", () => {
    render(<Toaster />);
    show("first", { variant: "warning" });
    show("second", { variant: "warning" });
    show("third", { variant: "warning" });
    show("fourth", { variant: "warning" });
    const stack = document.querySelector("[data-toaster]") as HTMLElement;
    // Clear of the pane headers (no top anchor) and of the pinned write/transport bars (lifted, not bottom-4).
    expect(stack).toHaveClass("bottom-34", "right-4", "w-72", "xl:w-sm", "flex-col-reverse", "max-w-[calc(100vw-2rem)]");
    expect(stack).toHaveClass("pointer-events-none");
    expect(stack).not.toHaveClass("top-14");
    expect(stack).not.toHaveClass("bottom-4");
    // jsdom's matchMedia matches nothing, i.e. the narrow (< xl) window.
    const shown = screen.getAllByRole("status").map((node) => node.textContent ?? "");
    expect(shown).toHaveLength(2);
    expect(shown[0]).toContain("fourth");
    expect(shown[1]).toContain("third");
    expect(screen.queryByText("second")).not.toBeInTheDocument();
    expect(screen.getByText("+2개 더 있어요")).toBeInTheDocument();

    const close = screen.getAllByRole("button", { name: "알림 닫기" })[0];
    fireEvent.click(close);
    expect(screen.getByText("second")).toBeInTheDocument();
    expect(screen.getByText("+1개 더 있어요")).toBeInTheDocument();
  });

  it("shows three from xl up", () => {
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({ ...original(query), matches: query === "(min-width: 1280px)" })) as typeof window.matchMedia;
    try {
      render(<Toaster />);
      for (const name of ["a", "b", "c", "d"]) show(name, { variant: "warning" });
      expect(screen.getAllByRole("status")).toHaveLength(3);
      expect(screen.getByText("+1개 더 있어요")).toBeInTheDocument();
    } finally {
      window.matchMedia = original;
    }
  });

  it("folds an older info/success toast into +N and drops it shortly after; errors stay (t19-c17b)", () => {
    vi.useFakeTimers();
    render(<Toaster />);
    show("saved", { variant: "success" });
    show("port failed", { variant: "error" });
    show("note", { variant: "info" });

    // The newest info keeps its slot; the older success folds; the error stays visible.
    expect(screen.queryByText("saved")).not.toBeInTheDocument();
    expect(screen.getByText("note")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("port failed");
    expect(screen.getByText("+1개 더 있어요")).toBeInTheDocument();

    advance(2000);
    expect(useToastStore.getState().toasts.map((t) => t.message)).toEqual(["port failed", "note"]);
    expect(screen.queryByText(/개 더 있어요/)).not.toBeInTheDocument();

    advance(60_000);
    expect(screen.getByRole("alert")).toHaveTextContent("port failed");
  });

  it("never folds a toast with an action (Undo) or a persistent one", () => {
    vi.useFakeTimers();
    render(<Toaster />);
    show("cleared", { variant: "success", action: { label: "되돌리기", onClick: () => {} } });
    show("kept", { variant: "info", persistent: true });
    show("newest", { variant: "info" });
    expect(screen.getByText("kept")).toBeInTheDocument();
    expect(screen.getByText("newest")).toBeInTheDocument();
    // Overflow, not folded: the Undo toast waits for a slot instead of being dropped.
    advance(COLLAPSED_DISMISS_MS);
    expect(useToastStore.getState().toasts.map((t) => t.message)).toContain("cleared");
  });
});
