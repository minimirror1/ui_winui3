import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { WizardField, WizardFrame } from "./WizardFrame";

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
    const card = body!.closest(".rounded-xl")!;
    expect(card.contains(heading) && card.contains(primary) && card.contains(progress)).toBe(true);
    expect(heading).toHaveFocus();
  });
});

describe("WizardFrame more-below hint", () => {
  // jsdom has no layout: give the body fixed scroll metrics, then move `scrollTop` and fire `scroll`.
  function renderWithMetrics(scrollHeight: number, clientHeight: number) {
    const result = render(
      <WizardFrame mode="full" step="store" title="Step" primary={{ label: "Next", onClick: vi.fn() }}>
        <input aria-label="Field" />
      </WizardFrame>,
    );
    const body = result.container.querySelector<HTMLElement>("[data-wizard-body]")!;
    Object.defineProperty(body, "scrollHeight", { configurable: true, value: scrollHeight });
    Object.defineProperty(body, "clientHeight", { configurable: true, value: clientHeight });
    const scrollTo = (top: number) => {
      body.scrollTop = top;
      fireEvent.scroll(body);
    };
    return { ...result, body, scrollTo };
  }
  const hint = (container: HTMLElement) => container.querySelector("[data-wizard-more]");

  it("shows an aria-hidden, non-interactive fade while content continues below, and hides it at the bottom", () => {
    const { container, body, scrollTo } = renderWithMetrics(900, 400);
    scrollTo(0);
    const fade = hint(container);
    expect(fade).not.toBeNull();
    expect(fade).toHaveAttribute("aria-hidden", "true");
    expect(fade).toHaveClass("pointer-events-none");
    expect(body.contains(fade)).toBe(false); // An overlay, not part of the scrolled content.

    scrollTo(300);
    expect(hint(container)).not.toBeNull();
    scrollTo(498); // Within the slack of the bottom.
    expect(hint(container)).toBeNull();
    scrollTo(100);
    expect(hint(container)).not.toBeNull();
  });

  it("shows no fade when the content fits", () => {
    const { container, scrollTo } = renderWithMetrics(400, 400);
    scrollTo(0);
    expect(hint(container)).toBeNull();
  });
});

describe("WizardFrame error reveal", () => {
  const original = Element.prototype.scrollIntoView;
  beforeEach(() => {
    Element.prototype.scrollIntoView = vi.fn();
  });
  afterEach(() => {
    Element.prototype.scrollIntoView = original;
  });
  const scrolled = () => vi.mocked(Element.prototype.scrollIntoView).mock.contexts as Element[];

  function Step() {
    const [error, setError] = useState<string | null>(null);
    const [alert, setAlert] = useState(false);
    return (
      <WizardFrame mode="full" step="key" title="Step" primary={{ label: "Next", onClick: () => setAlert(true) }}>
        <WizardField id="f" label="Key" error={error}>
          {(field) => <input {...field} />}
        </WizardField>
        <button onClick={() => { document.getElementById("f")?.focus(); setError("Required"); }}>Submit empty</button>
        {alert && <div role="alert">Wrong key</div>}
      </WizardFrame>
    );
  }

  it("scrolls a newly shown alert into view inside the body, nearest edge only", async () => {
    render(<Step />);
    expect(scrolled()).toHaveLength(0);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Next" })));
    expect(scrolled()).toEqual([screen.getByRole("alert")]);
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({ block: "nearest" });
  });

  it("reveals the whole field (with its error line) when the focused field turns invalid", async () => {
    render(<Step />);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Submit empty" })));
    const input = screen.getByRole("textbox", { name: "Key" });
    expect(input).toHaveFocus();
    expect(input).toHaveAttribute("aria-invalid", "true");
    const root = scrolled().at(-1)!;
    expect(root).toHaveAttribute("data-wizard-field");
    expect(root).toContainElement(screen.getByText("Required"));
  });

  it("does not scroll when a field that is not focused turns invalid", async () => {
    function Blurred() {
      const [error, setError] = useState<string | null>(null);
      return (
        <WizardFrame mode="full" step="key" title="Step">
          <WizardField id="g" label="Name" error={error}>
            {(field) => <input {...field} />}
          </WizardField>
          <button onClick={() => setError("Required")}>Blur check</button>
        </WizardFrame>
      );
    }
    render(<Blurred />);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Blur check" })));
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveAttribute("aria-invalid", "true");
    expect(scrolled()).toHaveLength(0);
  });
});
