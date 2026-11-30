import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { Input } from "./input";

describe("Input", () => {
  it("greys a disabled input at full opacity instead of fading it (t19-c11b)", () => {
    render(<Input aria-label="Host" placeholder="example.com" disabled />);
    const input = screen.getByRole("textbox", { name: "Host" });
    expect(input).toBeDisabled();
    const classes = input.className.split(/\s+/);
    expect(classes).toEqual(
      expect.arrayContaining([
        "disabled:bg-muted",
        "disabled:text-muted-foreground",
        "disabled:placeholder:text-muted-foreground/80",
      ]),
    );
    expect(classes).not.toContain("disabled:opacity-50");
  });

  it("keeps the field outline and appends caller classes", () => {
    render(<Input aria-label="Host" className="w-24" />);
    const classes = screen.getByRole("textbox", { name: "Host" }).className.split(/\s+/);
    expect(classes).toEqual(expect.arrayContaining(["border-input-border", "w-24"]));
  });
});
