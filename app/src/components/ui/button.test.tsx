import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Button } from "./button";

function classesOf(element: HTMLElement): string[] {
  return element.className.split(/\s+/);
}

/** Tailwind spacing step → px (h-6 = 24px). */
function sizePx(classes: string[], axis: "h" | "w"): number | undefined {
  const step = classes.map((name) => name.match(new RegExp(`^${axis}-(\\d+(?:\\.\\d+)?)$`))?.[1]).find(Boolean);
  return step === undefined ? undefined : Number(step) * 4;
}

describe("Button", () => {
  it("defaults to type=button, md size, primary variant", () => {
    render(<Button>Go</Button>);
    const button = screen.getByRole("button", { name: "Go" });
    expect(button).toHaveAttribute("type", "button");
    expect(classesOf(button)).toEqual(expect.arrayContaining(["h-9", "px-3", "text-sm", "font-medium"]));
  });

  it.each([
    ["icon", 32],
    ["icon-sm", 24],
    ["icon-lg", 40],
  ] as const)("size=%s is a square hit target of %ipx (>= 24×24, WCAG 2.5.8)", (size, px) => {
    render(
      <Button size={size} aria-label="Refresh">
        <svg aria-hidden="true" />
      </Button>,
    );
    const classes = classesOf(screen.getByRole("button", { name: "Refresh" }));
    expect(sizePx(classes, "h")).toBe(px);
    expect(sizePx(classes, "w")).toBe(px);
    expect(px).toBeGreaterThanOrEqual(24);
    expect(classes).toContain("shrink-0");
  });

  it.each([
    ["xs", ["h-6", "px-2", "text-xs"]],
    ["sm", ["h-8", "px-2.5", "text-xs"]],
    ["chip", ["h-7", "rounded-full", "px-2.5", "text-xs"]],
  ] as const)("size=%s keeps a >= 24px tall target", (size, expected) => {
    render(<Button size={size}>Label</Button>);
    const classes = classesOf(screen.getByRole("button", { name: "Label" }));
    expect(classes).toEqual(expect.arrayContaining([...expected]));
    expect(sizePx(classes, "h")).toBeGreaterThanOrEqual(24);
  });

  it("size=inline sets no box, so the text action flows in a sentence", () => {
    render(
      <Button variant="link" size="inline">
        Change
      </Button>,
    );
    const classes = classesOf(screen.getByRole("button", { name: "Change" }));
    expect(classes.filter((name) => /^(h|w|px|py|text)-/.test(name))).toEqual([]);
  });

  it("variant=link is an underlined, unweighted text action without a fill", () => {
    render(
      <Button variant="link" size="inline">
        Show in list
      </Button>,
    );
    const classes = classesOf(screen.getByRole("button", { name: "Show in list" }));
    expect(classes).toContain("underline");
    expect(classes).not.toContain("font-medium");
    expect(classes.some((name) => name.startsWith("bg-"))).toBe(false);
  });

  it("variant=ghost only paints on hover", () => {
    render(<Button variant="ghost">Back</Button>);
    const classes = classesOf(screen.getByRole("button", { name: "Back" }));
    expect(classes).toContain("hover:bg-muted");
    expect(classes.some((name) => name.startsWith("bg-") || name === "border")).toBe(false);
  });

  it("forwards handlers and disabled", () => {
    const onClick = vi.fn();
    const { rerender } = render(<Button onClick={onClick}>Go</Button>);
    fireEvent.click(screen.getByRole("button", { name: "Go" }));
    expect(onClick).toHaveBeenCalledTimes(1);
    rerender(
      <Button onClick={onClick} disabled>
        Go
      </Button>,
    );
    expect(screen.getByRole("button", { name: "Go" })).toBeDisabled();
  });

  it("greys disabled default, danger, outline and ghost buttons instead of fading them; link still fades", () => {
    render(
      <>
        <Button disabled>Primary</Button>
        <Button variant="outline" disabled>
          Outline
        </Button>
        <Button variant="ghost" disabled>
          Ghost
        </Button>
        <Button variant="danger" disabled>
          Danger
        </Button>
      </>,
    );
    for (const name of ["Primary", "Danger"]) {
      const filled = classesOf(screen.getByRole("button", { name }));
      expect(filled, name).toEqual(expect.arrayContaining(["disabled:bg-muted", "disabled:text-muted-foreground"]));
      expect(filled, name).not.toContain("disabled:opacity-50");
    }
    for (const name of ["Outline", "Ghost"]) {
      const classes = classesOf(screen.getByRole("button", { name }));
      expect(classes, name).toContain("disabled:text-muted-foreground");
      expect(classes, name).not.toContain("disabled:opacity-50");
      expect(classes, name).not.toContain("disabled:bg-muted");
    }
  });

  it("still fades a disabled link (inline text action, no box to grey)", () => {
    render(
      <Button variant="link" disabled>
        Link
      </Button>,
    );
    expect(classesOf(screen.getByRole("button", { name: "Link" }))).toContain("disabled:opacity-50");
  });
});
