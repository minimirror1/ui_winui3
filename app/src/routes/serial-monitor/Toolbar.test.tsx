import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { Toolbar } from "./Toolbar";
import { useSerialMonitorStore } from "@/stores/serialMonitorStore";

/**
 * At ~853px the toolbar's "자동 스크롤 켬" label used to visually clip/overlap its `Switch`
 * (read like "사동 스크롤") because the label text could wrap and the group row never wrapped as
 * a whole. These assertions pin the fix: the label never breaks mid-phrase, and each group can
 * drop to its own line before any of its children get squeezed.
 */
describe("serial-monitor Toolbar — auto-scroll label spacing", () => {
  beforeEach(() => {
    useSerialMonitorStore.getState().reset();
  });

  it("keeps the auto-scroll label on one line and unshrinkable", () => {
    render(<Toolbar tab="serial" exportItems={[]} selectedItems={[]} />);

    const label = screen.getByText("자동 스크롤 켬").closest("label");
    expect(label?.className).toContain("whitespace-nowrap");
    expect(label?.className).toContain("shrink-0");
  });

  it("lets the playback group wrap instead of compressing its children", () => {
    render(<Toolbar tab="serial" exportItems={[]} selectedItems={[]} />);

    const group = screen.getByRole("group", { name: "재생 제어" });
    expect(group.className).toContain("flex-wrap");
  });
});

/**
 * V7 (reaudit-c8) → Slice 4 (t19-c10b): one raised toolbar surface holding three self-contained groups
 * in reading order — capture, find, export (pushed right). No divider elements (they dangled at a line
 * end once the row wrapped); each group wraps as a unit instead.
 */
describe("serial-monitor Toolbar — one surface, three groups, no dividers", () => {
  beforeEach(() => {
    useSerialMonitorStore.getState().reset();
  });

  it("renders no divider elements", () => {
    const { container } = render(<Toolbar tab="serial" exportItems={[]} selectedItems={[]} />);
    expect(container.querySelectorAll('[aria-hidden="true"].w-px')).toHaveLength(0);
    expect(container.querySelector(".w-px")).toBeNull();
  });

  it("puts capture, find and export side by side on one wrapping card surface", () => {
    const { container } = render(<Toolbar tab="serial" exportItems={[]} selectedItems={[]} />);
    const playback = screen.getByRole("group", { name: "재생 제어" });
    const view = screen.getByRole("group", { name: "보기" });
    const exportGroup = screen.getByRole("group", { name: "내보내기" });

    const root = container.firstElementChild as HTMLElement;
    expect(Array.from(root.children)).toEqual([playback, view, exportGroup]);
    expect(root.className.split(" ")).toEqual(
      expect.arrayContaining(["flex-wrap", "bg-card", "shadow-surface", "border-border"]),
    );
    for (const group of [playback, view, exportGroup]) {
      expect(group.className).toContain("flex-wrap");
    }
    expect(exportGroup.className).toContain("ml-auto");
  });

  it("keeps each group's controls inside that group", () => {
    render(<Toolbar tab="serial" exportItems={[]} selectedItems={[]} />);
    const exportGroup = screen.getByRole("group", { name: "내보내기" });
    const view = screen.getByRole("group", { name: "보기" });
    for (const name of ["선택 복사", "전체 복사", "저장", "새 창으로 열기"]) {
      expect(exportGroup).toContainElement(screen.getByRole("button", { name }));
    }
    for (const name of ["이전", "다음"]) {
      expect(view).toContainElement(screen.getByRole("button", { name }));
    }
    expect(view).toContainElement(screen.getByRole("textbox", { name: "검색" }));
  });

  it("attaches previous / next to the search field as one input group", () => {
    render(<Toolbar tab="serial" exportItems={[]} selectedItems={[]} />);
    const field = screen.getByRole("textbox", { name: "검색" }).parentElement as HTMLElement;
    expect(field.className).toContain("border-input-border");
    expect(field).toContainElement(screen.getByRole("button", { name: "이전" }));
    expect(field).toContainElement(screen.getByRole("button", { name: "다음" }));
  });

  it("gives every button the same 32px height, with icons hidden from assistive tech", () => {
    const { container } = render(<Toolbar tab="serial" exportItems={[]} selectedItems={[]} />);
    for (const name of ["일시정지", "지우기", "선택 복사", "전체 복사", "저장", "새 창으로 열기"]) {
      expect(screen.getByRole("button", { name }).className, name).toContain("h-8");
    }
    expect(screen.getByRole("combobox", { name: "필터" }).className).toContain("h-8!");
    for (const icon of container.querySelectorAll("svg")) {
      expect(icon).toHaveAttribute("aria-hidden", "true");
    }
  });

  it("finds with the attached buttons and with Enter / Shift+Enter", () => {
    const findNext = vi.fn();
    const findPrevious = vi.fn();
    useSerialMonitorStore.setState({ findNext, findPrevious });
    render(<Toolbar tab="serial" exportItems={[]} selectedItems={[]} />);

    fireEvent.click(screen.getByRole("button", { name: "다음" }));
    fireEvent.click(screen.getByRole("button", { name: "이전" }));
    const search = screen.getByRole("textbox", { name: "검색" });
    fireEvent.keyDown(search, { key: "Enter" });
    fireEvent.keyDown(search, { key: "Enter", shiftKey: true });

    expect(findNext).toHaveBeenCalledTimes(2);
    expect(findPrevious).toHaveBeenCalledTimes(2);
  });
});
