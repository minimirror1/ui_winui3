import { afterEach, describe, expect, it } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import i18n from "@/i18n";
import { ShortcutsOverlay } from "./ShortcutsOverlay";
import { SHORTCUT_GROUPS, SHORTCUTS } from "./shortcuts";
import { Dialog, DialogTitle } from "@/components/ui/dialog";
import { HelpSheet } from "@/components/HelpSheet";
import { useHelpStore } from "@/stores/helpStore";

const t = (key: string) => i18n.t(key);
const pressQuestion = (init: KeyboardEventInit = {}) =>
  fireEvent.keyDown(document.activeElement ?? document.body, { key: "?", code: "Slash", shiftKey: true, ...init });

describe("ShortcutsOverlay", () => {
  afterEach(() => {
    act(() => useHelpStore.getState().close());
  });

  it("? opens a labelled dialog listing every shortcut, grouped", () => {
    render(<ShortcutsOverlay />);
    pressQuestion();

    const dialog = screen.getByRole("dialog", { name: t("Help_Shortcuts_Title") });
    for (const { group, labelKey } of SHORTCUT_GROUPS) {
      const section = within(dialog).getByRole("region", { name: t(labelKey) });
      for (const shortcut of SHORTCUTS.filter((entry) => entry.group === group)) {
        expect(within(section).getByText(t(shortcut.labelKey))).toBeInTheDocument();
      }
    }
    // The title takes focus first, so a screen reader announces the subject.
    expect(document.activeElement).toBe(within(dialog).getByRole("heading", { level: 2 }));
  });

  it("Esc closes it and focus goes back to what was focused when ? was pressed", () => {
    render(
      <>
        <button type="button">before</button>
        <ShortcutsOverlay />
      </>,
    );
    const before = screen.getByRole("button", { name: "before" });
    before.focus();
    pressQuestion();
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(before);
  });

  it("the close button closes it and returns focus too", () => {
    render(
      <>
        <button type="button">before</button>
        <ShortcutsOverlay />
      </>,
    );
    const before = screen.getByRole("button", { name: "before" });
    before.focus();
    pressQuestion();
    fireEvent.click(screen.getByRole("button", { name: t("Help_Close") }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(before);
  });

  it("is ignored while typing, during an IME composition, with Ctrl/Alt, or while a dialog is open", () => {
    const { rerender } = render(
      <>
        <input aria-label="field" />
        <div contentEditable suppressContentEditableWarning data-testid="editable" />
        <ShortcutsOverlay />
      </>,
    );
    screen.getByRole("textbox", { name: "field" }).focus();
    pressQuestion();
    expect(screen.queryByRole("dialog")).toBeNull();

    (document.activeElement as HTMLElement).blur();
    pressQuestion({ isComposing: true });
    pressQuestion({ ctrlKey: true });
    pressQuestion({ altKey: true });
    expect(screen.queryByRole("dialog")).toBeNull();

    rerender(
      <>
        <Dialog open onOpenChange={() => undefined}>
          <DialogTitle>Other</DialogTitle>
        </Dialog>
        <ShortcutsOverlay />
      </>,
    );
    pressQuestion();
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(screen.getByRole("dialog", { name: "Other" })).toBeInTheDocument();
  });

  it("HelpSheet's shortcut list renders the same SHORTCUTS source, in order", () => {
    render(
      <MemoryRouter>
        <HelpSheet />
      </MemoryRouter>,
    );
    act(() => useHelpStore.getState().open({ screenKey: "dashboard" }));
    const sheet = screen.getByRole("dialog");
    fireEvent.click(within(sheet).getByRole("button", { name: t("Help_Shortcuts_Title") }));
    const labels = Array.from(sheet.querySelectorAll("dl dd")).map((dd) => dd.textContent);
    expect(labels).toEqual(SHORTCUTS.map((shortcut) => t(shortcut.labelKey)));
    // Chords keep their `+`, alternatives get `/`.
    const caps = Array.from(sheet.querySelectorAll("dl dt")).map((dt) => dt.textContent);
    expect(caps).toContain("Ctrl+Z");
    expect(caps).toContain("[/]");
  });
});
