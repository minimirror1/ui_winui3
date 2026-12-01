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

describe("WizardFrame compact progress row", () => {
  it("puts counter, step rail and 나중에 하기 in one row with the current step marked, and draws no overlay over the body", () => {
    const { container } = render(
      <WizardFrame mode="full" step="store" title="Step" primary={{ label: "Next", onClick: vi.fn() }} onLater={vi.fn()}>
        <input aria-label="Field" />
      </WizardFrame>,
    );
    const rail = screen.getByRole("list");
    const row = rail.parentElement!;
    expect(row).toHaveClass("flex", "items-center");
    expect(row).toContainElement(screen.getByText(/3\s*\/\s*6|3.*6/));
    expect(row).toContainElement(screen.getByRole("button", { name: /나중에|Later|稍后/ }));
    expect(rail).toHaveClass("overflow-x-auto", "whitespace-nowrap");
    expect(rail.querySelectorAll('[aria-current="step"]')).toHaveLength(1);
    // Scroll shadows are the body's own background: nothing is laid over the content (t19-c23b).
    expect(container.querySelector("[data-wizard-more]")).toBeNull();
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
        {alert && (
          <div role="alert">
            Wrong key <button aria-expanded={false}>Details</button>
            <button>Re-enter key</button>
          </div>
        )}
      </WizardFrame>
    );
  }

  it("scrolls a newly shown alert into view inside the body, nearest edge only", async () => {
    render(<Step />);
    expect(scrolled()).toHaveLength(0);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Next" })));
    expect(scrolled()).toEqual([screen.getByRole("alert")]);
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({ block: "nearest", behavior: "smooth" });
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

  it("scrolls instantly under prefers-reduced-motion", async () => {
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({ ...original(query), matches: query.includes("reduce") })) as typeof window.matchMedia;
    try {
      render(<Step />);
      await act(async () => fireEvent.click(screen.getByRole("button", { name: "Next" })));
      expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({ block: "nearest", behavior: "auto" });
    } finally {
      window.matchMedia = original;
    }
  });

  it("moves focus from the primary button to the alert's first action, not to its details toggle", async () => {
    render(<Step />);
    const next = screen.getByRole("button", { name: "Next" });
    next.focus();
    await act(async () => fireEvent.click(next));
    expect(screen.getByRole("button", { name: "Re-enter key" })).toHaveFocus();
  });

  it("moves focus to the alert's first action when focus was lost to the page", async () => {
    render(<Step />);
    (document.activeElement as HTMLElement).blur();
    expect(document.body).toHaveFocus();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Next" })));
    expect(screen.getByRole("button", { name: "Re-enter key" })).toHaveFocus();
  });

  it("leaves focus in a field the user is typing in", async () => {
    render(<Step />);
    const input = screen.getByRole("textbox", { name: "Key" });
    input.focus();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Next" })));
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(input).toHaveFocus();
  });

  describe("alert about a field (data-wizard-error-anchor)", () => {
    function AnchoredStep() {
      const [alert, setAlert] = useState(false);
      return (
        <WizardFrame mode="full" step="key" title="Step" primary={{ label: "Next", onClick: () => setAlert(true) }}>
          <p>Where to find the key</p>
          <WizardField id="k" label="Key" errorAnchor>
            {(field) => <input {...field} />}
          </WizardField>
          {alert && (
            <div role="alert">
              Wrong key <button aria-expanded={false}>Details</button>
              <button>Retry</button>
            </div>
          )}
        </WizardFrame>
      );
    }
    const rect = (top: number, bottom: number) => ({ top, bottom, left: 0, right: 0, width: 0, height: bottom - top, x: 0, y: top, toJSON: () => ({}) });
    /** Body viewport 100–300 (200 px), scrolled 50 px; field and alert at the given viewport offsets. */
    async function showAlert(field: [number, number], alert: [number, number], action: [number, number] = [alert[1] - 40, alert[1] - 10]) {
      render(<AnchoredStep />);
      const body = document.querySelector<HTMLElement>("[data-wizard-body]")!;
      const scrollTo = vi.fn();
      body.scrollTo = scrollTo as unknown as typeof body.scrollTo;
      body.scrollTop = 50;
      Object.defineProperty(body, "clientHeight", { configurable: true, value: 200 });
      const original = Element.prototype.getBoundingClientRect;
      vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
        if (this === body) return rect(100, 300);
        if (this.hasAttribute("data-wizard-error-anchor")) return rect(...field);
        if (this.getAttribute("role") === "alert") return rect(...alert);
        if (this.textContent === "Retry") return rect(...action);
        return original.call(this);
      });
      await act(async () => fireEvent.click(screen.getByRole("button", { name: "Next" })));
      return scrollTo;
    }
    afterEach(() => vi.restoreAllMocks());

    it("scrolls the field's top to the body's top when field and alert fit together", async () => {
      // Field half hidden above the body (60–120), alert ends at 240: 180 px + insets fit in 200.
      const scrollTo = await showAlert([60, 120], [180, 240]);
      expect(scrollTo).toHaveBeenCalledWith({ top: 50 + 60 - 100 - 4, behavior: "smooth" });
      expect(scrolled()).toHaveLength(0);
    });

    it("scrolls down the same way when the alert is below the fold", async () => {
      const scrollTo = await showAlert([200, 260], [280, 380]);
      expect(scrollTo).toHaveBeenCalledWith({ top: 50 + 200 - 100 - 4, behavior: "smooth" });
    });

    it("does not scroll when both are already in sight", async () => {
      const scrollTo = await showAlert([110, 150], [160, 290]);
      expect(scrollTo).not.toHaveBeenCalled();
      expect(scrolled()).toHaveLength(0);
    });

    it("still puts the field on top when only field + the alert's action fit (a tall alert with details)", async () => {
      const scrollTo = await showAlert([60, 120], [130, 400], [220, 250]);
      expect(scrollTo).toHaveBeenCalledWith({ top: 50 + 60 - 100 - 4, behavior: "smooth" });
      expect(scrolled()).toHaveLength(0);
    });

    it("brings the alert's first action into view when not even field + action fit", async () => {
      const scrollTo = await showAlert([20, 80], [90, 400], [300, 330]);
      expect(scrollTo).not.toHaveBeenCalled();
      expect(scrolled()).toEqual([screen.getByRole("button", { name: "Retry" })]);
    });

    it("treats an inline confirmation (role=alertdialog) under an anchored field the same way (store dup-name, t19-c26b)", async () => {
      function Confirm() {
        const [ask, setAsk] = useState(false);
        return (
          <WizardFrame mode="full" step="store" title="Step" primary={{ label: "Next", onClick: () => setAsk(true) }}>
            <WizardField id="n" label="Name" errorAnchor>
              {(field) => <input {...field} />}
            </WizardField>
            {ask && (
              <div role="alertdialog" aria-label="Same name">
                <button>Rename</button>
              </div>
            )}
          </WizardFrame>
        );
      }
      render(<Confirm />);
      const body = document.querySelector<HTMLElement>("[data-wizard-body]")!;
      const scrollTo = vi.fn();
      body.scrollTo = scrollTo as unknown as typeof body.scrollTo;
      Object.defineProperty(body, "clientHeight", { configurable: true, value: 200 });
      const original = Element.prototype.getBoundingClientRect;
      vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
        if (this === body) return rect(100, 300);
        if (this.hasAttribute("data-wizard-error-anchor")) return rect(40, 100);
        if (this.getAttribute("role") === "alertdialog") return rect(110, 220);
        return original.call(this);
      });
      await act(async () => fireEvent.click(screen.getByRole("button", { name: "Next" })));
      expect(scrollTo).toHaveBeenCalledWith({ top: 40 - 100 - 4, behavior: "smooth" });
    });

    it("uses the anchor nearest above the alert when a step has several (store list + its pick error)", async () => {
      function Two() {
        const [alert, setAlert] = useState(false);
        return (
          <WizardFrame mode="full" step="store" title="Step" primary={{ label: "Next", onClick: () => setAlert(true) }}>
            <WizardField id="a" label="First" errorAnchor>
              {(field) => <input {...field} />}
            </WizardField>
            <div data-wizard-error-anchor="" data-testid="second" />
            {alert && <p role="alert">Pick one</p>}
          </WizardFrame>
        );
      }
      render(<Two />);
      const body = document.querySelector<HTMLElement>("[data-wizard-body]")!;
      const scrollTo = vi.fn();
      body.scrollTo = scrollTo as unknown as typeof body.scrollTo;
      Object.defineProperty(body, "clientHeight", { configurable: true, value: 200 });
      const second = screen.getByTestId("second");
      const original = Element.prototype.getBoundingClientRect;
      vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
        if (this === body) return rect(100, 300);
        if (this === second) return rect(250, 290);
        if (this.hasAttribute("data-wizard-error-anchor")) return rect(10, 60);
        if (this.getAttribute("role") === "alert") return rect(300, 330);
        return original.call(this);
      });
      await act(async () => fireEvent.click(screen.getByRole("button", { name: "Next" })));
      expect(scrollTo).toHaveBeenCalledWith({ top: 250 - 100 - 4, behavior: "smooth" });
    });
  });

  it("does not move focus or scroll for an alert already there on first render", () => {
    render(
      <WizardFrame mode="full" step="key" title="Step">
        <div role="alert">
          Offline <button>Retry</button>
        </div>
      </WizardFrame>,
    );
    expect(screen.getByRole("heading", { level: 2, name: "Step" })).toHaveFocus();
    expect(scrolled()).toHaveLength(0);
  });
});
