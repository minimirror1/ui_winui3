import { useCallback, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { Dialog, DialogBody, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./dialog";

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

/**
 * Layout contract: the panel never grows past the window, the body is the one scroll container, and
 * the header/footer sit outside it so the actions stay on screen however long the content is.
 */
describe("Dialog — bounded height, scrolling body", () => {
  function LongDialog({ size }: { size?: "sm" | "md" | "lg" }) {
    return (
      <Dialog open onOpenChange={() => {}} size={size}>
        <DialogHeader>
          <DialogTitle>Long</DialogTitle>
        </DialogHeader>
        <DialogBody data-testid="body">
          {Array.from({ length: 200 }, (_, i) => (
            <p key={i}>Line {i}</p>
          ))}
        </DialogBody>
        <DialogFooter>
          <button>OK</button>
        </DialogFooter>
      </Dialog>
    );
  }

  it("caps the panel at the window and lays it out as a column that can scroll as a fallback", () => {
    render(<LongDialog />);
    const panel = screen.getByRole("dialog");
    expect(panel).toHaveClass("flex", "flex-col", "max-h-[calc(100dvh-2rem)]", "overflow-y-auto", "w-full");
    expect(panel.className).toMatch(/max-w-\[min\(calc\(100vw-2rem\),28rem\)\]/);
  });

  it("maps size to a width cap that never exceeds the window", () => {
    const { unmount } = render(<LongDialog size="md" />);
    expect(screen.getByRole("dialog").className).toContain("max-w-[min(calc(100vw-2rem),36rem)]");
    unmount();
    render(<LongDialog size="lg" />);
    expect(screen.getByRole("dialog").className).toContain("max-w-[min(calc(100vw-2rem),48rem)]");
  });

  it("makes the body the scroll container, with header and footer outside it and not shrinking", () => {
    render(<LongDialog />);
    const panel = screen.getByRole("dialog");
    const body = screen.getByTestId("body");
    const header = screen.getByText("Long").parentElement!;
    const footer = screen.getByText("OK").parentElement!;

    expect(body).toHaveClass("min-h-0", "overflow-y-auto");
    expect(header).toHaveClass("shrink-0");
    expect(footer).toHaveClass("shrink-0");
    // Header, body, footer are siblings directly in the panel: the long content stays in the body.
    expect(Array.from(panel.children)).toEqual([header, body, footer]);
    expect(body).toContainElement(screen.getByText("Line 199"));
    expect(body).not.toContainElement(screen.getByText("OK"));
    expect(screen.getByText("OK")).toBeInTheDocument();
  });

  it("keeps Esc, initial focus and the focus trap working across header/body/footer", () => {
    const onOpenChange = vi.fn();
    render(
      <Dialog open onOpenChange={onOpenChange}>
        <DialogHeader>
          <DialogTitle>Form</DialogTitle>
        </DialogHeader>
        <DialogBody>
          <input aria-label="field" />
        </DialogBody>
        <DialogFooter>
          <button>Save</button>
        </DialogFooter>
      </Dialog>,
    );
    const field = screen.getByLabelText("field");
    const save = screen.getByText("Save");
    expect(field).toHaveFocus();

    save.focus();
    fireEvent.keyDown(save, { key: "Tab" });
    expect(field).toHaveFocus();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("becomes a labelled tab stop only when it overflows and holds nothing focusable", () => {
    // jsdom does no layout, so fake an overflowing box.
    const scrollHeight = vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(1000);
    const clientHeight = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(100);
    try {
      const { unmount } = render(
        <Dialog open onOpenChange={() => {}}>
          <DialogHeader>
            <DialogTitle>Message</DialogTitle>
          </DialogHeader>
          <DialogBody data-testid="text-body">
            <p>Very long text</p>
          </DialogBody>
          <DialogFooter>
            <button>OK</button>
          </DialogFooter>
        </Dialog>,
      );
      const textBody = screen.getByTestId("text-body");
      expect(textBody).toHaveAttribute("tabindex", "0");
      expect(textBody).toHaveAttribute("role", "region");
      expect(textBody).toHaveAccessibleName("Message");
      unmount();

      render(
        <Dialog open onOpenChange={() => {}}>
          <DialogHeader>
            <DialogTitle>Form</DialogTitle>
          </DialogHeader>
          <DialogBody data-testid="form-body">
            <input aria-label="field" />
          </DialogBody>
        </Dialog>,
      );
      expect(screen.getByTestId("form-body")).not.toHaveAttribute("tabindex");
    } finally {
      scrollHeight.mockRestore();
      clientHeight.mockRestore();
    }
  });

  it("is not a tab stop when the content fits", () => {
    render(
      <Dialog open onOpenChange={() => {}}>
        <DialogHeader>
          <DialogTitle>Short</DialogTitle>
        </DialogHeader>
        <DialogBody data-testid="body">
          <p>Short text</p>
        </DialogBody>
        <DialogFooter>
          <button>OK</button>
        </DialogFooter>
      </Dialog>,
    );
    expect(screen.getByTestId("body")).not.toHaveAttribute("tabindex");
    expect(screen.getByText("OK")).toHaveFocus();
  });

  it("moves focus to a tabIndex=-1 title on open without drawing a ring on it", () => {
    function TitleFocus() {
      const ref = useRef<HTMLHeadingElement>(null);
      return (
        <Dialog open onOpenChange={() => {}} initialFocusRef={ref}>
          <DialogHeader>
            <DialogTitle ref={ref} tabIndex={-1}>
              Subject
            </DialogTitle>
            <DialogDescription>Summary</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <button>OK</button>
          </DialogFooter>
        </Dialog>
      );
    }
    render(<TitleFocus />);
    const title = screen.getByRole("heading", { name: "Subject" });
    expect(title).toHaveFocus();
    // No ring on it: `app.css` drops the outline for a tabindex=-1 target inside a dialog (pinned in
    // `test/theme-contrast.test.ts`), and the global ring rule skips [tabindex="-1"].
    expect(title).toHaveAttribute("tabindex", "-1");
    expect(screen.getByRole("dialog")).toHaveAccessibleName("Subject");
    expect(screen.getByText("Summary")).toHaveClass("text-muted-foreground");
  });

  it("renders the footer as a bordered band bleeding to the panel edges, actions right-aligned", () => {
    render(
      <Dialog open onOpenChange={() => {}}>
        <DialogHeader>
          <DialogTitle>Test</DialogTitle>
        </DialogHeader>
        <DialogFooter>
          <button>OK</button>
        </DialogFooter>
      </Dialog>,
    );
    const footer = screen.getByText("OK").parentElement!;
    for (const name of ["-mx-4", "-mb-4", "border-t", "bg-canvas", "justify-end"]) {
      expect(footer).toHaveClass(name);
    }
  });
});
