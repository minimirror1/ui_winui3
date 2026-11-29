import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { useToastStore } from "@/stores/toastStore";
import { Toaster } from "./Toaster";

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
  });

  it("shows a pushed toast and lets the user dismiss it", () => {
    render(<Toaster />);

    act(() => {
      useToastStore.getState().show("settings save failed");
    });
    expect(screen.getByText("settings save failed")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("auto-dismisses after 5 seconds", () => {
    vi.useFakeTimers();
    render(<Toaster />);

    act(() => {
      useToastStore.getState().show("auto dismiss me");
    });
    expect(screen.getByText("auto dismiss me")).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("keeps a persistent toast past the auto-dismiss delay until the user dismisses it", () => {
    vi.useFakeTimers();
    render(<Toaster />);

    act(() => {
      useToastStore.getState().show("settings were reset", { persistent: true });
    });
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(screen.getByText("settings were reset")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
