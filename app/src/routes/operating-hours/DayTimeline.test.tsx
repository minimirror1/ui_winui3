import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { DayTimeline } from "./DayTimeline";

const hours = (openMinutes: number, closeMinutes: number, isClosed = false) => ({ openMinutes, closeMinutes, isClosed });

// The pieces are told apart by the colour they are drawn in — which is what the operator reads.
const SERVER_BAR = '[class*="--ops-server-accent"]';
const DEVICE_LINE = '[class*="--ops-device-accent"]';
const DIFF = '[class*="--ops-diff"]';

function pieces(container: HTMLElement, selector: string) {
  return [...container.querySelectorAll<HTMLElement>(selector)].map((el) => [el.style.left, el.style.width]);
}

describe("DayTimeline", () => {
  it("places the on-screen hours on a 0–24h track", () => {
    const { container } = render(<DayTimeline server={hours(630, 1260)} device={null} />);
    expect(pieces(container, SERVER_BAR)).toEqual([["43.75%", "43.75%"]]);
  });

  it("draws the server bar solid, not faded (opacity-70 was 2.10:1 on the light track, q10-c9-C)", () => {
    const { container } = render(<DayTimeline server={hours(630, 1260)} device={null} />);
    expect(container.querySelector(SERVER_BAR)?.className).not.toMatch(/opacity/);
  });

  it("is hidden from assistive tech", () => {
    const { container } = render(<DayTimeline server={hours(630, 1260)} device={hours(630, 1260)} />);
    expect(container.firstElementChild).toHaveAttribute("aria-hidden", "true");
  });

  it("draws no server bar for a closed day", () => {
    const { container } = render(<DayTimeline server={hours(540, 1320, true)} device={null} />);
    expect(pieces(container, SERVER_BAR)).toEqual([]);
  });

  it("draws no device line or difference until the device has been read", () => {
    const { container } = render(<DayTimeline server={hours(630, 1260)} device={null} />);
    expect(pieces(container, DEVICE_LINE)).toEqual([]);
    expect(pieces(container, DIFF)).toEqual([]);
  });

  it("draws the device's hours as a line, with nothing in the diff colour when they match", () => {
    const { container } = render(<DayTimeline server={hours(630, 1260)} device={hours(630, 1260)} />);
    expect(pieces(container, DEVICE_LINE)).toEqual([["43.75%", "43.75%"]]);
    expect(pieces(container, DIFF)).toEqual([]);
  });

  it("marks where the device disagrees in the diff colour", () => {
    // Server closes 22:00, device 21:30 → 21:30–22:00 differs.
    const late = render(<DayTimeline server={hours(630, 1320)} device={hours(630, 1290)} />);
    expect(pieces(late.container, DIFF)).toEqual([[`${(1290 / 1440) * 100}%`, `${(30 / 1440) * 100}%`]]);

    // Server closed, device 11:00–20:00 → no bar, the whole device line differs.
    const closed = render(<DayTimeline server={hours(540, 1320, true)} device={hours(660, 1200)} />);
    expect(pieces(closed.container, SERVER_BAR)).toEqual([]);
    expect(pieces(closed.container, DIFF)).toEqual([[`${(660 / 1440) * 100}%`, "37.5%"]]);
  });

  it("splits an overnight day at midnight and draws both pieces in the warning colour", () => {
    // 22:00 → 02:00.
    const { container } = render(<DayTimeline server={hours(1320, 120)} device={null} />);
    expect(pieces(container, SERVER_BAR)).toEqual([]);
    expect(pieces(container, DIFF)).toEqual([
      [`${(1320 / 1440) * 100}%`, `${(120 / 1440) * 100}%`],
      ["0%", `${(120 / 1440) * 100}%`],
    ]);
  });
});
