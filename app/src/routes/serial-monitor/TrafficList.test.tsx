import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { TrafficList } from "./TrafficList";
import { TrafficRow, TRAFFIC_ROW_HEIGHT } from "./TrafficRow";
import type { SerialTrafficEntryDto } from "@/ipc/SerialTrafficEntryDto";

const VIEWPORT_HEIGHT = 360;

function entries(count: number): SerialTrafficEntryDto[] {
  return Array.from({ length: count }, (_, index) => ({
    seq: index + 1,
    timestampMs: 1_700_000_000_000 + index,
    direction: index % 2 === 0 ? "tx" : "rx",
    line: `frame ${index + 1}`,
    packet: null,
  }));
}

describe("TrafficList", () => {
  beforeEach(() => {
    // `@tanstack/react-virtual` measures the scroll container with `offsetWidth`/`offsetHeight`,
    // which jsdom always reports as 0 — so without this the window it computes is empty. These are
    // the numbers a real 360px-tall container would give.
    Object.defineProperty(HTMLElement.prototype, "offsetWidth", {
      configurable: true,
      value: 800,
    });
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
      configurable: true,
      value: VIEWPORT_HEIGHT,
    });
  });

  afterEach(() => {
    Reflect.deleteProperty(HTMLElement.prototype, "offsetWidth");
    Reflect.deleteProperty(HTMLElement.prototype, "offsetHeight");
  });

  it("mounts only a window of rows for a 5,000 entry buffer", () => {
    render(
      <TrafficList
        items={entries(5_000)}
        rowHeight={TRAFFIC_ROW_HEIGHT}
        autoScroll={false}
        emptyLabel="empty"
        label="Serial"
        renderRow={(entry) => <TrafficRow entry={entry} />}
      />,
    );

    const rendered = screen.getAllByText(/^frame \d+$/);
    expect(rendered.length).toBeGreaterThan(0);
    // A viewport's worth plus overscan — nowhere near the 5,000 a plain `items.map()` would mount.
    expect(rendered.length).toBeLessThan(100);
    expect(screen.getByText("frame 1")).toBeInTheDocument();
    expect(screen.queryByText("frame 5000")).not.toBeInTheDocument();
  });

  it("shows the empty label instead of an empty scroll area", () => {
    render(
      <TrafficList
        items={[]}
        rowHeight={TRAFFIC_ROW_HEIGHT}
        autoScroll
        emptyLabel="No traffic recorded yet."
        label="Serial"
        renderRow={(entry) => <TrafficRow entry={entry} />}
      />,
    );

    expect(screen.getByText("No traffic recorded yet.")).toBeInTheDocument();
  });

  it("stripes odd rows with the zebra band and keeps every row at the fixed virtualizer height", () => {
    render(
      <TrafficList
        items={entries(6)}
        rowHeight={TRAFFIC_ROW_HEIGHT}
        autoScroll={false}
        emptyLabel="empty"
        label="Serial"
        renderRow={(entry) => <TrafficRow entry={entry} />}
      />,
    );

    const slot = (n: number) => screen.getByText(`frame ${n}`).parentElement?.parentElement as HTMLElement;
    expect(slot(1)).not.toHaveClass("bg-muted/50");
    expect(slot(2)).toHaveClass("bg-muted/50");
    expect(slot(3)).not.toHaveClass("bg-muted/50");
    expect(screen.getByText("frame 2").parentElement).toHaveStyle({ height: `${TRAFFIC_ROW_HEIGHT}px` });
    expect(screen.getByRole("log", { name: "Serial" })).toHaveClass("bg-card");
  });
});
