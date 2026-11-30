import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { PacketRow } from "./PacketRow";
import { TrafficRow } from "./TrafficRow";
import type { PacketSummaryDto } from "@/ipc/PacketSummaryDto";
import type { SerialTrafficEntryDto } from "@/ipc/SerialTrafficEntryDto";

const TIMESTAMP = new Date(2026, 0, 15, 9, 15, 0, 828).getTime();

function entry(
  overrides: Partial<SerialTrafficEntryDto> = {},
  packet: Partial<PacketSummaryDto> | null = null,
): SerialTrafficEntryDto {
  return {
    seq: 7,
    timestampMs: TIMESTAMP,
    direction: "tx",
    line: "00 01 01 00 00",
    packet:
      packet === null
        ? null
        : {
            isValid: true,
            isResponse: false,
            command: "PING",
            status: null,
            srcId: 0,
            tarId: 1,
            payloadLength: 0,
            summary: "PING REQUEST (PING REQUEST)",
            parseError: null,
            ...packet,
          },
    ...overrides,
  };
}

describe("PacketRow", () => {
  it("renders the decoded summary and reports the row's seq when clicked", () => {
    const onSelect = vi.fn();
    render(<PacketRow entry={entry({}, {})} selected={false} onSelect={onSelect} />);

    const row = screen.getByRole("button");
    expect(row).toHaveTextContent(">[09:15:00.828] cmd=PING src=0 tar=1 status=-");
    expect(row).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(row);

    expect(onSelect).toHaveBeenCalledWith(7);
  });

  it("colours the row by traffic direction", () => {
    const { rerender } = render(
      <PacketRow entry={entry({ direction: "tx" }, {})} selected={false} onSelect={() => {}} />,
    );
    expect(screen.getByRole("button").innerHTML).toContain("text-serial-tx");

    rerender(
      <PacketRow entry={entry({ direction: "rx" }, {})} selected={false} onSelect={() => {}} />,
    );
    expect(screen.getByRole("button").innerHTML).toContain("text-serial-rx");
  });

  it("marks a frame the decoder rejected, keeping the reason reachable", () => {
    render(
      <PacketRow
        entry={entry({}, { isValid: false, parseError: "Cannot parse binary header" })}
        selected
        onSelect={() => {}}
      />,
    );

    expect(screen.getByRole("button")).toHaveAttribute("aria-pressed", "true");
    const warning = screen.getByTitle("Cannot parse binary header");
    expect(warning).toHaveTextContent("⚠");
    expect(warning).toHaveClass("text-[var(--conn-critical)]");

    const row = screen.getByRole("button");
    expect(row.innerHTML).toContain("text-[var(--conn-critical)]");
    expect(row.innerHTML).not.toContain("0_72");
  });
});

describe("TrafficRow", () => {
  it("lays out timestamp, direction arrow and payload as three columns", () => {
    render(<TrafficRow entry={entry()} />);

    expect(screen.getByText("09:15:00.828")).toBeInTheDocument();
    expect(screen.getByText("↑")).toHaveClass("text-serial-tx");
    expect(screen.getByText("00 01 01 00 00")).toBeInTheDocument();
  });

  it("uses the RX arrow and colour for inbound frames", () => {
    render(<TrafficRow entry={entry({ direction: "rx" })} />);

    expect(screen.getByText("↓")).toHaveClass("text-serial-rx");
  });

  it("tints the selected row (where find-next lands) with --primary-subtle, muted timestamp in tabular figures", () => {
    const { rerender } = render(<TrafficRow entry={entry()} selected onSelect={() => {}} />);
    expect(screen.getByRole("button")).toHaveClass("bg-primary-subtle");
    expect(screen.getByText("09:15:00.828")).toHaveClass("tabular-nums", "text-muted-foreground");

    rerender(<TrafficRow entry={entry()} selected={false} onSelect={() => {}} />);
    expect(screen.getByRole("button")).not.toHaveClass("bg-primary-subtle");
    expect(screen.getByRole("button")).toHaveClass("hover:bg-muted");
  });

  it("uses the same selected tint on a packet row", () => {
    render(<PacketRow entry={entry({}, {})} selected onSelect={() => {}} />);
    expect(screen.getByRole("button")).toHaveClass("bg-primary-subtle");
  });
});
