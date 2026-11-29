import { describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Dialog, DialogTitle } from "./dialog";
import { Menu } from "./menu";

function renderMenu(overrides?: { disabledFirst?: boolean }) {
  const onSelectA = vi.fn();
  const onSelectB = vi.fn();
  render(
    <Menu
      label="목록 관리"
      items={[
        { label: "A", onSelect: onSelectA, disabled: overrides?.disabledFirst },
        { label: "B", onSelect: onSelectB },
      ]}
    />,
  );
  return { onSelectA, onSelectB };
}

describe("Menu", () => {
  it("opens on click and focuses the first enabled item", () => {
    renderMenu();

    fireEvent.click(screen.getByRole("button", { name: "목록 관리" }));

    expect(screen.getByRole("menu", { name: "목록 관리" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "A" })).toHaveFocus();
  });

  it("skips a disabled item when focusing on open", () => {
    renderMenu({ disabledFirst: true });

    fireEvent.click(screen.getByRole("button", { name: "목록 관리" }));

    expect(screen.getByRole("menuitem", { name: "B" })).toHaveFocus();
  });

  it("ArrowDown moves focus to the next item", () => {
    renderMenu();

    fireEvent.click(screen.getByRole("button", { name: "목록 관리" }));
    fireEvent.keyDown(screen.getByRole("menu"), { key: "ArrowDown" });

    expect(screen.getByRole("menuitem", { name: "B" })).toHaveFocus();
  });

  it("Escape closes the menu, refocuses the trigger, and prevents the default action", () => {
    renderMenu();

    const trigger = screen.getByRole("button", { name: "목록 관리" });
    fireEvent.click(trigger);

    const notCanceled = fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });

    expect(notCanceled).toBe(false);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it("closes when a mousedown lands outside the menu", () => {
    renderMenu();

    fireEvent.click(screen.getByRole("button", { name: "목록 관리" }));
    expect(screen.getByRole("menu")).toBeInTheDocument();

    fireEvent.mouseDown(document.body);

    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("selecting an item returns focus to the trigger before running onSelect (q10-c9-C)", () => {
    const { onSelectB } = renderMenu();
    const trigger = screen.getByRole("button", { name: "목록 관리" });
    let focusedDuringSelect: Element | null = null;
    onSelectB.mockImplementation(() => {
      focusedDuringSelect = document.activeElement;
    });

    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("menuitem", { name: "B" }));

    expect(onSelectB).toHaveBeenCalledTimes(1);
    // A Dialog opened from onSelect records this as its opener.
    expect(focusedDuringSelect).toBe(trigger);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it("a dialog opened from an item gives focus back to the trigger when it closes", () => {
    function WithDialog() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <Menu label="목록 관리" items={[{ label: "편집", onSelect: () => setOpen(true) }]} />
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogTitle>편집</DialogTitle>
            <button type="button" onClick={() => setOpen(false)}>
              닫기
            </button>
          </Dialog>
        </>
      );
    }
    render(<WithDialog />);
    const trigger = screen.getByRole("button", { name: "목록 관리" });

    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("menuitem", { name: "편집" }));
    expect(screen.getByRole("button", { name: "닫기" })).toHaveFocus();

    fireEvent.click(screen.getByRole("button", { name: "닫기" }));

    expect(trigger).toHaveFocus();
  });

  it("an outside click on a non-focusable spot returns focus to the trigger", async () => {
    renderMenu();
    const trigger = screen.getByRole("button", { name: "목록 관리" });
    fireEvent.click(trigger);
    expect(screen.getByRole("menuitem", { name: "A" })).toHaveFocus();

    fireEvent.mouseDown(document.body);

    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it("an outside click on a focusable element leaves focus on that element", async () => {
    render(
      <>
        <Menu label="목록 관리" items={[{ label: "A", onSelect: vi.fn() }]} />
        <input aria-label="검색" />
      </>,
    );
    const input = screen.getByRole("textbox", { name: "검색" });
    fireEvent.click(screen.getByRole("button", { name: "목록 관리" }));

    // What a browser does on a real click: mousedown, then focus moves to the clicked field.
    fireEvent.mouseDown(input);
    input.focus();
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(input).toHaveFocus();
  });

  it("a disabled item is skipped and cannot be selected", () => {
    const { onSelectA } = renderMenu({ disabledFirst: true });

    fireEvent.click(screen.getByRole("button", { name: "목록 관리" }));

    expect(screen.getByRole("menuitem", { name: "A" })).toBeDisabled();
    fireEvent.click(screen.getByRole("menuitem", { name: "A" }));
    expect(onSelectA).not.toHaveBeenCalled();
  });
});
