import { useCallback, useState } from "react";
import { flushSync } from "react-dom";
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

  it("returns focus to the element that opened it when it closes", () => {
    function Opener() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button onClick={() => setOpen(true)}>Open</button>
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogHeader>
              <DialogTitle>Test</DialogTitle>
            </DialogHeader>
            <button>Inside</button>
          </Dialog>
        </>
      );
    }
    render(<Opener />);
    const opener = screen.getByText("Open");
    opener.focus();

    fireEvent.click(opener);
    expect(screen.getByText("Inside")).toHaveFocus();

    fireEvent.keyDown(document, { key: "Escape" });

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
  });

  it("leaves focus alone on close when the opener is no longer in the document", () => {
    function Opener() {
      const [open, setOpen] = useState(false);
      return (
        <>
          {!open && <button onClick={() => setOpen(true)}>Open</button>}
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogHeader>
              <DialogTitle>Test</DialogTitle>
            </DialogHeader>
            <button>Inside</button>
          </Dialog>
        </>
      );
    }
    render(<Opener />);
    const opener = screen.getByText("Open");
    opener.focus();
    fireEvent.click(opener);

    fireEvent.keyDown(document, { key: "Escape" });

    expect(opener).not.toBeInTheDocument();
    expect(screen.getByText("Open")).not.toHaveFocus();
  });
});

/**
 * A dialog opened over another (the unsaved-edits confirm over the help sheet). Both listen on
 * `document`, so without a rule for who answers, Escape would close both and each focus trap would
 * pull Tab back into its own panel.
 */
describe("Dialog — one opened over another", () => {
  function Stack({
    topOpen,
    onUnderOpenChange,
    onTopOpenChange,
  }: {
    topOpen: boolean;
    onUnderOpenChange: (open: boolean) => void;
    onTopOpenChange: (open: boolean) => void;
  }) {
    return (
      <>
        <Dialog open onOpenChange={onUnderOpenChange}>
          <DialogHeader>
            <DialogTitle>Under</DialogTitle>
          </DialogHeader>
          <button>Under first</button>
          <button>Under last</button>
        </Dialog>
        <Dialog open={topOpen} onOpenChange={onTopOpenChange}>
          <DialogHeader>
            <DialogTitle>Top</DialogTitle>
          </DialogHeader>
          <button>Top first</button>
          <button>Top last</button>
        </Dialog>
      </>
    );
  }

  /** The lower dialog is open first; the upper one opens on the re-render, like a confirm. */
  function openStack() {
    const under = vi.fn();
    const top = vi.fn();
    const view = render(<Stack topOpen={false} onUnderOpenChange={under} onTopOpenChange={top} />);
    view.rerender(<Stack topOpen onUnderOpenChange={under} onTopOpenChange={top} />);
    return { under, top, view };
  }

  it("answers Escape in the topmost dialog only", () => {
    const { under, top } = openStack();

    fireEvent.keyDown(document, { key: "Escape" });

    expect(top).toHaveBeenCalledTimes(1);
    expect(top).toHaveBeenCalledWith(false);
    expect(under).not.toHaveBeenCalled();
  });

  it("gives Escape back to the dialog underneath once the top one is closed", () => {
    const { under, top, view } = openStack();

    view.rerender(<Stack topOpen={false} onUnderOpenChange={under} onTopOpenChange={top} />);
    fireEvent.keyDown(document, { key: "Escape" });

    expect(under).toHaveBeenCalledWith(false);
    expect(top).not.toHaveBeenCalled();
  });

  it("keeps Tab inside the topmost dialog: wraps within it, and leaves a Tab in the middle to the browser", () => {
    openStack();
    const topFirst = screen.getByText("Top first");
    const topLast = screen.getByText("Top last");
    expect(document.activeElement).toBe(topFirst);

    // Not at an edge: the browser moves focus. The dialog underneath must not cancel that and
    // pull focus into its own panel.
    expect(fireEvent.keyDown(topFirst, { key: "Tab" })).toBe(true);
    expect(document.activeElement).toBe(topFirst);

    topLast.focus();
    expect(fireEvent.keyDown(topLast, { key: "Tab" })).toBe(false);
    expect(document.activeElement).toBe(topFirst);

    expect(fireEvent.keyDown(topFirst, { key: "Tab", shiftKey: true })).toBe(false);
    expect(document.activeElement).toBe(topLast);
  });

  it("does not hand the keystroke down when the top dialog closes itself in the middle of it", () => {
    // In a browser React can commit between two listeners of one event, so by the time the lower
    // dialog's listener runs, the dialog that answered Escape is already gone. A dialog whose
    // `onOpenChange` changes re-adds its listener, which puts the lower one after the upper one,
    // as here: only the lower handler changes, the upper one is stable.
    const under = vi.fn();
    function Harness({ underHandler }: { underHandler: (open: boolean) => void }) {
      const [topOpen, setTopOpen] = useState(false);
      const closeTop = useCallback(() => flushSync(() => setTopOpen(false)), []);
      return (
        <>
          <button onClick={() => setTopOpen(true)}>open top</button>
          <Stack topOpen={topOpen} onUnderOpenChange={underHandler} onTopOpenChange={closeTop} />
        </>
      );
    }
    const view = render(<Harness underHandler={under} />);
    fireEvent.click(screen.getByText("open top"));
    expect(screen.getAllByRole("dialog")).toHaveLength(2);
    const reSubscribedUnder = vi.fn();
    view.rerender(<Harness underHandler={reSubscribedUnder} />);

    fireEvent.keyDown(document, { key: "Escape" });

    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(reSubscribedUnder).not.toHaveBeenCalled();
    expect(under).not.toHaveBeenCalled();
  });
});
