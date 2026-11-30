import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { ListEmpty } from "./ListEmpty";

describe("ListEmpty", () => {
  it("centres a muted, decorative icon over the label", () => {
    const { container } = render(<ListEmpty label="No traffic recorded yet." />);

    const label = screen.getByText("No traffic recorded yet.");
    const box = label.parentElement!;
    expect(box).toHaveClass("items-center", "justify-center", "text-center", "text-muted-foreground");
    expect(container.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  });
});
