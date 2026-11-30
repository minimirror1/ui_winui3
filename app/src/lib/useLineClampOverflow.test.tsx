import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";
import { useRef } from "react";
import { useLineClampOverflow } from "./useLineClampOverflow";

function Probe({ text }: { text: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const overflowing = useLineClampOverflow(ref, [text]);
  return (
    <p ref={ref} data-overflowing={String(overflowing)}>
      {text}
    </p>
  );
}

describe("useLineClampOverflow", () => {
  afterEach(() => vi.restoreAllMocks());

  it("is true only when the content is taller than the clamped box", () => {
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(32);
    const scroll = vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(32);
    const { container, rerender } = render(<Probe text="short" />);
    expect(container.querySelector("p")).toHaveAttribute("data-overflowing", "false");

    scroll.mockReturnValue(80);
    rerender(<Probe text="a much longer hint" />);
    expect(container.querySelector("p")).toHaveAttribute("data-overflowing", "true");
  });
});
