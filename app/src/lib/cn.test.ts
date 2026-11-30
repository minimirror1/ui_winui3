import { describe, expect, it } from "vitest";
import { cn } from "./cn";

describe("cn", () => {
  it("drops falsy parts", () => {
    expect(cn("a", false, null, undefined, "", "b")).toBe("a b");
    expect(cn()).toBe("");
  });

  it.each([
    ["bg-muted", "bg-primary", "bg-primary"],
    ["bg-primary", "bg-[var(--danger)]", "bg-[var(--danger)]"],
    ["bg-primary-subtle", "bg-switch-off", "bg-switch-off"],
    ["bg-card", "bg-[var(--danger-subtle)]", "bg-[var(--danger-subtle)]"],
    ["text-muted-foreground", "text-[color:var(--danger)]", "text-[color:var(--danger)]"],
    ["text-foreground", "text-[var(--conn-critical)]", "text-[var(--conn-critical)]"],
    ["text-sm", "text-2xs", "text-2xs"],
    ["text-xs", "text-[11px]", "text-[11px]"],
    ["px-3", "px-1", "px-1"],
    ["h-9", "h-7", "h-7"],
    ["w-8", "w-xs", "w-xs"],
    ["w-xs", "w-72", "w-72"],
    ["border", "border-2", "border-2"],
    ["border-border", "border-input-border", "border-input-border"],
    ["shadow-sm", "shadow-surface", "shadow-surface"],
    ["hover:bg-muted", "hover:bg-card", "hover:bg-card"],
  ])("later %s → %s resolves to %s", (base, override, expected) => {
    expect(cn(base, override)).toBe(expected);
  });

  it.each([
    ["text-primary", "text-2xs"], // colour vs size
    ["text-2xs", "text-[var(--danger)]"], // size vs colour (unlabelled var reads as colour)
    ["border", "border-border"], // width vs colour
    ["p-2", "px-1"], // px refines p
    ["shadow-surface", "hover:shadow-surface-hover"], // different variants
    ["bg-primary", "disabled:bg-muted"],
    ["h-9", "h-8!"], // important is its own layer
    ["size-4", "h-5"],
  ])("keeps %s and %s", (a, b) => {
    expect(cn(a, b)).toBe(`${a} ${b}`);
  });

  it("an important class replaces an earlier important class of the same group", () => {
    expect(cn("h-8!", "h-7!")).toBe("h-7!");
  });
});
