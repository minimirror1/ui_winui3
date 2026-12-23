import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { PacketHeader, PacketRow } from "./PacketRow";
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
  it("names a CMD_UNSUPPORTED answer in the UI language, with the refused opcode", () => {
    render(
      <PacketRow
        entry={entry({ direction: "rx" }, { command: "Unsupported(0x24)", status: "Error", isResponse: true })}
        selected={false}
        onSelect={() => {}}
      />,
    );

    expect(screen.getByText("지원하지 않는 CMD (0x24)")).toBeInTheDocument();
  });

  it("lays the decoded fields out as columns, keeps the summary line as tooltip, and reports its seq", () => {
    const onSelect = vi.fn();
    render(<PacketRow entry={entry({}, {})} selected={false} onSelect={onSelect} />);

    const row = screen.getByRole("button");
    // The exact export/summary string stays reachable on the row.
    expect(row).toHaveAttribute("title", ">[09:15:00.828] cmd=PING src=0 tar=1 status=-");
    expect(row).toHaveAttribute("aria-pressed", "false");
    expect(row).toHaveAccessibleName("송신 09:15:00.828 PING 0 1 -");

    const cells = Array.from(row.children).map((cell) => cell.textContent);
    expect(cells).toEqual(["↑송신", "09:15:00.828", "PING", "0", "1", "-"]);
    expect(within(row).getByText("09:15:00.828")).toHaveClass("tabular-nums", "text-muted-foreground");
    expect(within(row).getByText("PING")).toHaveClass("truncate");
    expect(within(row).getByText("PING")).toHaveAttribute("title", "PING");
    expect(within(row).getByText("0")).toHaveClass("text-right");
    expect(within(row).getByText("1")).toHaveClass("text-right");
    expect(within(row).getByText("-")).toHaveClass("text-muted-foreground");

    fireEvent.click(row);

    expect(onSelect).toHaveBeenCalledWith(7);
  });

  it("colours the direction arrow by traffic direction and names it for screen readers", () => {
    const { rerender } = render(
      <PacketRow entry={entry({ direction: "tx" }, {})} selected={false} onSelect={() => {}} />,
    );
    expect(screen.getByText("↑")).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByText("↑").parentElement).toHaveClass("text-serial-tx");
    expect(screen.getByText("송신")).toHaveClass("sr-only");

    rerender(
      <PacketRow entry={entry({ direction: "rx" }, {})} selected={false} onSelect={() => {}} />,
    );
    expect(screen.getByText("↓").parentElement).toHaveClass("text-serial-rx");
    expect(screen.getByText("수신")).toHaveClass("sr-only");
  });

  it("shows a long command in full via its tooltip while the status column stays visible", () => {
    render(
      <PacketRow
        entry={entry({}, { command: "MOTION_FILE_TRANSFER_COMMIT_ACK", status: "Ok", isResponse: true })}
        selected={false}
        onSelect={() => {}}
      />,
    );

    expect(screen.getByText("MOTION_FILE_TRANSFER_COMMIT_ACK")).toHaveAttribute(
      "title",
      "MOTION_FILE_TRANSFER_COMMIT_ACK",
    );
    const status = screen.getByText("Ok");
    expect(status).not.toHaveClass("text-muted-foreground");
    expect(status).not.toHaveClass("text-[var(--conn-critical)]");
  });

  it("paints an Error status with the danger token, whatever its case", () => {
    const { rerender } = render(
      <PacketRow entry={entry({}, { status: "Error" })} selected={false} onSelect={() => {}} />,
    );
    expect(screen.getByText("Error")).toHaveClass("text-[var(--conn-critical)]", "font-semibold");

    rerender(<PacketRow entry={entry({}, { status: "ERROR" })} selected={false} onSelect={() => {}} />);
    expect(screen.getByText("ERROR")).toHaveClass("text-[var(--conn-critical)]");
  });

  it("marks a frame the decoder rejected, keeping the reason reachable", () => {
    render(
      <PacketRow
        entry={entry({}, { isValid: false, command: "", parseError: "Cannot parse binary header" })}
        selected
        onSelect={() => {}}
      />,
    );

    const row = screen.getByRole("button");
    expect(row).toHaveAttribute("aria-pressed", "true");
    expect(row).toHaveAttribute("title", ">[09:15:00.828] cmd=- src=0 tar=1 status=-");
    const warning = screen.getByTitle("Cannot parse binary header");
    expect(warning).toHaveTextContent("⚠");
    expect(warning).toHaveClass("text-[var(--conn-critical)]");
    expect(warning.nextElementSibling).toHaveTextContent("-");
    expect(warning.nextElementSibling).toHaveClass("text-[var(--conn-critical)]");
    expect(row.innerHTML).not.toContain("0_72");
  });
});

describe("PacketHeader", () => {
  it("labels every column with the same width classes the rows use", () => {
    render(
      <>
        <PacketHeader />
        <PacketRow entry={entry({}, {})} selected={false} onSelect={() => {}} />
      </>,
    );

    const header = screen.getByText("시간").parentElement!.parentElement!;
    expect(Array.from(header.children).map((cell) => cell.textContent)).toEqual([
      "방향",
      "시간",
      "명령",
      "송신",
      "수신",
      "상태",
    ]);
    expect(screen.getByText("방향")).toHaveClass("sr-only");

    const row = screen.getByRole("button");
    const widths = (el: Element) =>
      Array.from(el.children).map((cell) =>
        Array.from(cell.classList).filter((name) => /^(w-|flex-1|min-w-0|text-right)/.test(name)),
      );
    expect(widths(header)).toEqual(widths(row));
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
