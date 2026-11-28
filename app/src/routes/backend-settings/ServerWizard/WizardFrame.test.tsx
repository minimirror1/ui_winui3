import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { WizardFrame } from "./WizardFrame";

describe("WizardFrame layout", () => {
  it("scrolls only the step body; progress, title and footer stay outside the scroll area", () => {
    render(
      <WizardFrame mode="full" step="store" title="Step title" description="Step description" primary={{ label: "Next", onClick: vi.fn() }} onBack={vi.fn()} onLater={vi.fn()}>
        <input aria-label="Field" />
      </WizardFrame>,
    );
    const body = screen.getByLabelText("Field").closest("[data-wizard-body]");
    expect(body).not.toBeNull();
    expect(body).toHaveClass("overflow-y-auto", "min-h-0");

    const heading = screen.getByRole("heading", { level: 2, name: "Step title" });
    const progress = screen.getByRole("list");
    const primary = screen.getByRole("button", { name: "Next" });
    for (const fixed of [heading, progress, primary]) {
      expect(body!.contains(fixed)).toBe(false);
    }
    // Heading and footer share one card, so they can never be scrolled apart.
    const card = body!.parentElement!.parentElement!;
    expect(card.contains(heading) && card.contains(primary) && card.contains(progress)).toBe(true);
    expect(heading).toHaveFocus();
  });
});
