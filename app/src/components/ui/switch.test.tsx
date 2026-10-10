import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { Switch } from "./switch";

describe("Switch", () => {
  // Regression (GUI polish P4): the thumb is `absolute` inside a <button>, whose content box
  // centers children. Without an explicit `left-0` its static position is the track's centre,
  // so `translate-x-[18px]` pushed the checked thumb ~10px past the track and painted over the
  // first character of the adjacent label ("자동 스크롤 켬" → "·동 스크롤 켬").
  it("anchors the thumb to the track's left edge so translations stay inside the track", () => {
    render(<Switch checked onCheckedChange={() => {}} aria-label="auto" />);
    const track = screen.getByRole("switch", { name: "auto" });
    const thumb = track.querySelector("span");
    expect(track.className).toContain("w-9");
    expect(track.className).toContain("shrink-0");
    expect(thumb?.className).toContain("absolute");
    expect(thumb?.className).toContain("left-0");
    expect(thumb?.className).toContain("translate-x-[18px]");
  });

  it("uses the 2px inset when unchecked and toggles on click", () => {
    const onChange = vi.fn();
    render(<Switch checked={false} onCheckedChange={onChange} aria-label="auto" />);
    const track = screen.getByRole("switch", { name: "auto" });
    expect(track.querySelector("span")?.className).toContain("translate-x-0.5");
    fireEvent.click(track);
    expect(onChange).toHaveBeenCalledWith(true);
  });
});
