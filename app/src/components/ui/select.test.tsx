import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { Select } from "./select";

describe("Select", () => {
  it("greys a disabled select at full opacity instead of fading it (t19-c10b)", () => {
    render(
      <Select aria-label="Filter" disabled>
        <option value="all">All</option>
      </Select>,
    );
    const select = screen.getByRole("combobox", { name: "Filter" });
    expect(select).toBeDisabled();
    const classes = select.className.split(/\s+/);
    expect(classes).toEqual(expect.arrayContaining(["disabled:bg-muted", "disabled:text-muted-foreground"]));
    expect(classes).not.toContain("disabled:opacity-50");
  });

  it("keeps the field outline and appends caller classes", () => {
    render(
      <Select aria-label="Filter" className="h-8!">
        <option value="all">All</option>
      </Select>,
    );
    const classes = screen.getByRole("combobox", { name: "Filter" }).className.split(/\s+/);
    expect(classes).toEqual(expect.arrayContaining(["border-input-border", "h-8!"]));
  });
});
