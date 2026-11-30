import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { useRef } from "react";
import { useSerialMonitorHotkeys } from "./useSerialMonitorHotkeys";
import { useSerialMonitorStore } from "@/stores/serialMonitorStore";
import { Dialog, DialogTitle } from "@/components/ui/dialog";

function Harness({ withDialog = false }: { withDialog?: boolean }) {
  const searchRef = useRef<HTMLInputElement>(null);
  useSerialMonitorHotkeys(searchRef);
  return (
    <>
      <input ref={searchRef} aria-label="search" defaultValue="0x5A" />
      <input aria-label="other" />
      {withDialog && (
        <Dialog open onOpenChange={() => undefined}>
          <DialogTitle>Other</DialogTitle>
        </Dialog>
      )}
    </>
  );
}

const actions = {
  togglePause: vi.fn(),
  clear: vi.fn(() => Promise.resolve()),
  findNext: vi.fn(),
  findPrevious: vi.fn(),
};
const original = useSerialMonitorStore.getState();

const press = (init: KeyboardEventInit) => fireEvent.keyDown(document.activeElement ?? document.body, init);

describe("useSerialMonitorHotkeys", () => {
  beforeEach(() => {
    Object.values(actions).forEach((fn) => fn.mockClear());
    act(() => useSerialMonitorStore.setState(actions));
  });
  afterEach(() => {
    act(() => useSerialMonitorStore.setState(original, true));
    (document.activeElement as HTMLElement | null)?.blur();
  });

  it("P toggles pause, Alt+L clears", () => {
    render(<Harness />);
    expect(press({ code: "KeyP", key: "p" })).toBe(false); // preventDefault'ed
    expect(actions.togglePause).toHaveBeenCalledTimes(1);
    expect(press({ code: "KeyL", key: "l", altKey: true })).toBe(false);
    expect(actions.clear).toHaveBeenCalledTimes(1);
  });

  it("matches on the physical key, so a Korean input mode still works", () => {
    render(<Harness />);
    press({ code: "KeyP", key: "ㅔ" });
    expect(actions.togglePause).toHaveBeenCalledTimes(1);
  });

  it("P / Alt+L are ignored in inputs, during IME composition, with other modifiers, on repeat and with a dialog open", () => {
    const { rerender } = render(<Harness />);
    press({ code: "KeyP", key: "p", isComposing: true });
    press({ code: "KeyP", key: "p", repeat: true });
    press({ code: "KeyP", key: "P", shiftKey: true });
    press({ code: "KeyP", key: "p", ctrlKey: true });
    press({ code: "KeyL", key: "l" }); // plain L is not clear
    press({ code: "KeyL", key: "l", ctrlKey: true }); // Ctrl+L belongs to the webview
    press({ code: "KeyL", key: "l", ctrlKey: true, altKey: true }); // AltGr
    screen.getByRole("textbox", { name: "other" }).focus();
    press({ code: "KeyP", key: "p" });
    press({ code: "KeyL", key: "l", altKey: true });
    (document.activeElement as HTMLElement).blur();
    rerender(<Harness withDialog />);
    press({ code: "KeyP", key: "p" });
    press({ code: "KeyL", key: "l", altKey: true });
    expect(actions.togglePause).not.toHaveBeenCalled();
    expect(actions.clear).not.toHaveBeenCalled();
  });

  it("Ctrl+F focuses and selects the search box (even from another input) and swallows the webview find", () => {
    render(<Harness />);
    screen.getByRole("textbox", { name: "other" }).focus();
    expect(press({ code: "KeyF", key: "f", ctrlKey: true })).toBe(false);
    const search = screen.getByRole("textbox", { name: "search" }) as HTMLInputElement;
    expect(document.activeElement).toBe(search);
    expect([search.selectionStart, search.selectionEnd]).toEqual([0, search.value.length]);
  });

  it("F3 / Shift+F3 find next / previous and are swallowed", () => {
    render(<Harness />);
    expect(press({ key: "F3", code: "F3" })).toBe(false);
    expect(actions.findNext).toHaveBeenCalledTimes(1);
    screen.getByRole("textbox", { name: "search" }).focus();
    press({ key: "F3", code: "F3", shiftKey: true });
    expect(actions.findPrevious).toHaveBeenCalledTimes(1);
  });

  it("Ctrl+F / F3 do nothing during IME composition or while a dialog is open", () => {
    const { rerender } = render(<Harness />);
    press({ key: "F3", code: "F3", isComposing: true });
    rerender(<Harness withDialog />);
    press({ key: "F3", code: "F3" });
    press({ code: "KeyF", key: "f", ctrlKey: true });
    expect(actions.findNext).not.toHaveBeenCalled();
    expect(document.activeElement).not.toBe(screen.getByRole("textbox", { name: "search" }));
  });
});
