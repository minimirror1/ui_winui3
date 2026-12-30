import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Progress } from "./progress";

describe("components/ui — Progress", () => {
  it("clamps and reports a determinate value", () => {
    render(<Progress value={140} />);
    const bar = screen.getByRole("progressbar");
    expect(bar).toHaveAttribute("aria-valuenow", "100");
    expect((bar.firstElementChild as HTMLElement).style.width).toBe("100%");
    expect(bar).toHaveClass("h-1.5", "rounded-full", "bg-muted");
  });

  it("indeterminate has no value and only slides under motion-safe (reduced motion: still)", () => {
    render(<Progress value={0} indeterminate />);
    const bar = screen.getByRole("progressbar");
    expect(bar).not.toHaveAttribute("aria-valuenow");
    const indicator = bar.firstElementChild as HTMLElement;
    expect(indicator.className).toContain("motion-safe:animate-[progress-indeterminate");
    expect(indicator.className).not.toMatch(/(^|\s)animate-/);
    expect(indicator.style.width).toBe("");
  });

  it("puts the label left and the percentage right, and names the bar with the label", () => {
    render(<Progress value={42.4} label="Sending" showValue />);
    expect(screen.getByRole("progressbar", { name: "Sending" })).toHaveAttribute("aria-valuenow", "42");
    expect(screen.getByText("42%")).toBeInTheDocument();
  });

  it("takes a name without a caption, and a track that shows on the canvas", () => {
    const { container } = render(<Progress value={10} ariaLabel="Reading" onCanvas />);
    const bar = screen.getByRole("progressbar", { name: "Reading" });
    expect(container.firstElementChild).toBe(bar);
    expect(bar).toHaveClass("bg-border");
    expect(bar).not.toHaveClass("bg-muted");
  });

  it("xs size and a tone colour for a status meter", () => {
    render(<Progress value={50} size="xs" color="var(--status-running)" />);
    const bar = screen.getByRole("progressbar");
    expect(bar).toHaveClass("h-[3px]");
    const indicator = bar.firstElementChild as HTMLElement;
    expect(indicator.style.backgroundColor).toBe("var(--status-running)");
    expect(indicator).not.toHaveClass("bg-primary");
  });
});
