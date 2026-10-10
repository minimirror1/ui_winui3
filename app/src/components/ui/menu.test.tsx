import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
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

  it("a disabled item is skipped and cannot be selected", () => {
    const { onSelectA } = renderMenu({ disabledFirst: true });

    fireEvent.click(screen.getByRole("button", { name: "목록 관리" }));

    expect(screen.getByRole("menuitem", { name: "A" })).toBeDisabled();
    fireEvent.click(screen.getByRole("menuitem", { name: "A" }));
    expect(onSelectA).not.toHaveBeenCalled();
  });
});
