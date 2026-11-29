import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { Switch } from "./switch";

function Controlled() {
  const [checked, setChecked] = useState(false);
  return <Switch checked={checked} onCheckedChange={setChecked} aria-label="auto" />;
}

describe("Switch", () => {
  // Regression (GUI polish P4): the thumb is `absolute` inside a <button>, whose content box
  // centers children. Without an explicit `left-0` its static position is the track's centre,
  // so a translation pushed the checked thumb past the track and painted over the first character
  // of the adjacent label ("자동 스크롤 켬" → "·동 스크롤 켬").
  it("anchors the thumb to the track's left edge so translations stay inside the track", () => {
    render(<Switch checked onCheckedChange={() => {}} aria-label="auto" />);
    const track = screen.getByRole("switch", { name: "auto" });
    const thumb = track.querySelector("span");
    expect(track.className).toContain("shrink-0");
    expect(thumb?.className).toContain("absolute");
    expect(thumb?.className).toContain("left-0");
    // 44px track − 20px thumb − 2px inset = 22px.
    expect(thumb?.className).toContain("translate-x-[22px]");
  });

  it("is a 24×44px target (WCAG 2.5.8 needs ≥ 24×24) with a 20px thumb", () => {
    render(<Switch checked={false} onCheckedChange={() => {}} aria-label="auto" />);
    const track = screen.getByRole("switch", { name: "auto" });
    expect(track.className).toMatch(/(?:^|\s)h-6(?:\s|$)/);
    expect(track.className).toMatch(/(?:^|\s)w-11(?:\s|$)/);
    expect(track.querySelector("span")?.className).toMatch(/(?:^|\s)h-5 w-5(?:\s|$)/);
  });

  it("paints the off track with --switch-off, not the 1.27:1 --border", () => {
    render(<Switch checked={false} onCheckedChange={() => {}} aria-label="auto" />);
    const track = screen.getByRole("switch", { name: "auto" });
    expect(track.className).toContain("bg-[hsl(var(--switch-off))]");
    expect(track.className).not.toContain("--border");
  });

  it("is a native button with role=switch and no focus style of its own (the global ring applies)", () => {
    render(<Switch checked={false} onCheckedChange={() => {}} aria-label="auto" />);
    const track = screen.getByRole("switch", { name: "auto" });
    expect(track.tagName).toBe("BUTTON");
    expect(track).toHaveAttribute("type", "button");
    expect(track.className).not.toMatch(/outline-none|focus-visible:/);
  });

  it("uses the 2px inset when unchecked and toggles on click", () => {
    const onChange = vi.fn();
    render(<Switch checked={false} onCheckedChange={onChange} aria-label="auto" />);
    const track = screen.getByRole("switch", { name: "auto" });
    expect(track.querySelector("span")?.className).toContain("translate-x-0.5");
    fireEvent.click(track);
    expect(onChange).toHaveBeenCalledWith(true);
  });

  // jsdom does not synthesize a native button's Space/Enter activation, so the keyboard half is the
  // contract the browser needs: a real <button> that nothing cancels the keys on.
  it("flips aria-checked on click; Space and Enter reach the native button uncancelled", () => {
    render(<Controlled />);
    const track = screen.getByRole("switch", { name: "auto" });
    expect(track).toHaveAttribute("aria-checked", "false");
    fireEvent.click(track);
    expect(track).toHaveAttribute("aria-checked", "true");
    fireEvent.click(track);
    expect(track).toHaveAttribute("aria-checked", "false");
    track.focus();
    expect(track).toHaveFocus();
    for (const key of [" ", "Enter"]) {
      expect(fireEvent.keyDown(track, { key }), `${JSON.stringify(key)} keydown`).toBe(true);
      expect(fireEvent.keyUp(track, { key }), `${JSON.stringify(key)} keyup`).toBe(true);
    }
  });

  it("does not toggle when disabled", () => {
    const onChange = vi.fn();
    render(<Switch checked={false} onCheckedChange={onChange} disabled aria-label="auto" />);
    const track = screen.getByRole("switch", { name: "auto" });
    expect(track).toBeDisabled();
    fireEvent.click(track);
    expect(onChange).not.toHaveBeenCalled();
  });
});
