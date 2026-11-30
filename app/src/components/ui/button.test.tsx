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

describe("components/ui — Button pending / succeeded (t19-c15b)", () => {
  const icon = <svg data-testid="lead-icon" aria-hidden="true" />;

  it("pending swaps the icon slot for a spinner, keeps the label and focus, and swallows clicks", () => {
    const onClick = vi.fn();
    const { rerender } = render(
      <Button icon={icon} onClick={onClick}>
        Send
      </Button>,
    );
    const button = screen.getByRole("button", { name: "Send" });
    expect(screen.getByTestId("lead-icon")).toBeInTheDocument();
    expect(button).not.toHaveAttribute("aria-busy");

    rerender(
      <Button icon={icon} onClick={onClick} pending>
        Send
      </Button>,
    );
    expect(screen.queryByTestId("lead-icon")).not.toBeInTheDocument();
    expect(button.querySelector("[data-pending-spinner]")).not.toBeNull();
    expect(button).toHaveAttribute("aria-busy", "true");
    expect(button).toHaveAttribute("aria-disabled", "true");
    // aria-disabled, not disabled: still focusable, so a keyboard user is not dropped to <body>.
    expect(button).not.toBeDisabled();
    button.focus();
    expect(button).toHaveFocus();
    fireEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
    // The spinner only turns with motion allowed.
    expect(button.querySelector("[data-pending-spinner]")?.getAttribute("class")).toContain("motion-safe:animate-spin");
  });

  it("keeps the same icon slot box in every state (no layout shift)", () => {
    const slotOf = (pending: boolean, succeeded: boolean) => {
      const { unmount } = render(
        <Button icon={icon} pending={pending} succeeded={succeeded}>
          Save
        </Button>,
      );
      const slot = screen.getByRole("button", { name: "Save" }).firstElementChild?.firstElementChild as HTMLElement;
      const classes = slot.className;
      unmount();
      return classes;
    };
    const idle = slotOf(false, false);
    expect(idle).toContain("size-3.5");
    expect(slotOf(true, false)).toBe(idle);
    expect(slotOf(false, true)).toBe(idle);
  });

  it("pending without an icon centres the spinner over a transparent label, keeping the name", () => {
    render(<Button pending>Stop</Button>);
    const button = screen.getByRole("button", { name: "Stop" });
    expect(button.querySelector("[data-pending-spinner]")).not.toBeNull();
    expect(screen.getByText("Stop")).toHaveClass("opacity-0");
    expect(classesOf(button)).toContain("relative");
  });

  it("a pending primary drops the full blue fill for the muted --primary-subtle pair, same box (t19-c17b)", () => {
    const { rerender } = render(<Button icon={icon}>Play</Button>);
    const button = screen.getByRole("button", { name: "Play" });
    const idle = classesOf(button);
    expect(idle).toEqual(expect.arrayContaining(["bg-primary", "text-primary-foreground"]));

    rerender(
      <Button icon={icon} pending>
        Play
      </Button>,
    );
    const busy = classesOf(button);
    expect(busy).toEqual(expect.arrayContaining(["bg-primary-subtle", "text-primary"]));
    expect(busy).not.toContain("bg-primary");
    expect(busy).not.toContain("text-primary-foreground");
    expect(button).toHaveAttribute("aria-busy", "true");
    // No layout shift: the size utilities are unchanged.
    expect(busy).toEqual(expect.arrayContaining(["h-9", "px-3", "text-sm"]));
  });

  it("a pending danger drops the full red fill for the muted --danger-subtle pair, same box (t19-c18b)", () => {
    const { rerender } = render(
      <Button icon={icon} variant="danger">
        Stop
      </Button>,
    );
    const button = screen.getByRole("button", { name: "Stop" });
    expect(classesOf(button)).toEqual(expect.arrayContaining(["bg-[var(--danger)]", "text-danger-foreground"]));

    rerender(
      <Button icon={icon} variant="danger" pending>
        Stop
      </Button>,
    );
    const busy = classesOf(button);
    expect(busy).toEqual(expect.arrayContaining(["bg-[var(--danger-subtle)]", "text-[color:var(--danger)]"]));
    expect(busy).not.toContain("bg-[var(--danger)]");
    expect(busy).not.toContain("text-danger-foreground");
    expect(busy).not.toContain("bg-muted");
    expect(button.querySelector("[data-pending-spinner]")).not.toBeNull();
    expect(button).toHaveAttribute("aria-busy", "true");
    expect(busy).toEqual(expect.arrayContaining(["h-9", "px-3", "text-sm"]));
  });

  it("succeeded shows a success-tinted check in the icon slot; pending wins over it", () => {
    const { rerender } = render(
      <Button icon={icon} variant="outline" succeeded>
        Push
      </Button>,
    );
    const button = screen.getByRole("button", { name: "Push" });
    const check = button.querySelector("[data-succeeded-check]") as HTMLElement;
    expect(check).not.toBeNull();
    expect(check.getAttribute("class")).toContain("text-[var(--conn-success-fg)]");
    expect(screen.queryByTestId("lead-icon")).not.toBeInTheDocument();
    rerender(
      <Button icon={icon} variant="outline" succeeded pending>
        Push
      </Button>,
    );
    expect(button.querySelector("[data-succeeded-check]")).toBeNull();
    expect(button.querySelector("[data-pending-spinner]")).not.toBeNull();
  });

  it("on a filled button the check keeps the label colour (contrast on --primary)", () => {
    render(
      <Button icon={icon} succeeded>
        Push
      </Button>,
    );
    const check = screen.getByRole("button", { name: "Push" }).querySelector("[data-succeeded-check]") as Element;
    expect(check.getAttribute("class")).not.toContain("conn-success-fg");
  });
});
