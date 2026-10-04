import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { Dialog, DialogHeader, DialogTitle } from "./dialog";

/** Covers the keyboard contract added on top of the no-Radix portal modal: Escape, initial focus, and the hand-rolled focus trap. */
describe("Dialog", () => {
  it("calls onOpenChange(false) on Escape", () => {
    const onOpenChange = vi.fn();
    render(
      <Dialog open onOpenChange={onOpenChange}>
        <DialogHeader>
          <DialogTitle>Test</DialogTitle>
        </DialogHeader>
        <button>First</button>
      </Dialog>,
    );

    fireEvent.keyDown(document, { key: "Escape" });

    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("focuses the first focusable element inside the panel when it opens", () => {
    render(
      <Dialog open onOpenChange={() => {}}>
        <DialogHeader>
          <DialogTitle>Test</DialogTitle>
        </DialogHeader>
        <button>First</button>
        <button>Second</button>
      </Dialog>,
    );

    expect(document.activeElement).toBe(screen.getByText("First"));
  });

  it("wraps Tab/Shift+Tab focus between the first and last focusable element", () => {
    render(
      <Dialog open onOpenChange={() => {}}>
        <DialogHeader>
          <DialogTitle>Test</DialogTitle>
        </DialogHeader>
        <button>First</button>
        <button>Last</button>
      </Dialog>,
    );

    const first = screen.getByText("First");
    const last = screen.getByText("Last");

    last.focus();
    fireEvent.keyDown(last, { key: "Tab" });
    expect(document.activeElement).toBe(first);

    first.focus();
    fireEvent.keyDown(first, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(last);
  });

  it("reclaims focus for the panel when Tab is pressed while focus has left it (e.g. on body)", () => {
    render(
      <Dialog open onOpenChange={() => {}}>
        <DialogHeader>
          <DialogTitle>Test</DialogTitle>
        </DialogHeader>
        <button>First</button>
        <button>Last</button>
      </Dialog>,
    );

    (document.activeElement as HTMLElement).blur();
    expect(document.activeElement).toBe(document.body);

    fireEvent.keyDown(document, { key: "Tab" });

    expect(document.activeElement).toBe(screen.getByText("First"));
  });
});
