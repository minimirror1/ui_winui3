import { describe, expect, it } from "vitest";
import {
  directionArrow,
  directionColorClass,
  directionPrefix,
  displayLine,
  packetSummaryLine,
  timestampText,
} from "./serialTraffic";
import type { SerialTrafficEntryDto } from "@/ipc/SerialTrafficEntryDto";

/** A local 09:15:00.828, so the formatter is checked without depending on the host timezone. */
const LOCAL_TIMESTAMP = new Date(2026, 0, 15, 9, 15, 0, 828).getTime();

function entry(overrides: Partial<SerialTrafficEntryDto> = {}): SerialTrafficEntryDto {
  return {
    seq: 1,
    timestampMs: LOCAL_TIMESTAMP,
    direction: "tx",
    line: "00 01 01 00 00",
    packet: null,
    ...overrides,
  };
}

describe("serialTraffic", () => {
  it("maps direction to the C# arrow and prefix", () => {
    expect(directionArrow("tx")).toBe("↑");
    expect(directionArrow("rx")).toBe("↓");
    expect(directionPrefix("tx")).toBe(">");
    expect(directionPrefix("rx")).toBe("<");
  });

  it("colours TX and RX from distinct theme tokens", () => {
    expect(directionColorClass("tx")).toContain("text-serial-tx");
    expect(directionColorClass("rx")).toContain("text-serial-rx");
  });

  it("formats the timestamp as HH:mm:ss.fff with zero padding", () => {
    expect(timestampText(LOCAL_TIMESTAMP)).toBe("09:15:00.828");
    expect(timestampText(new Date(2026, 0, 15, 0, 0, 0, 5).getTime())).toBe("00:00:00.005");
  });

  it("builds the export line format the log files keep", () => {
    expect(displayLine(entry())).toBe(">[09:15:00.828]00 01 01 00 00");
    expect(displayLine(entry({ direction: "rx" }))).toBe("<[09:15:00.828]00 01 01 00 00");
  });

  it("renders the packet summary with decoded fields", () => {
    const summary = packetSummaryLine(
      entry({
        packet: {
          isValid: true,
          isResponse: true,
          command: "PONG",
          status: "Ok",
          srcId: 3,
          tarId: 0,
          payloadLength: 10,
          summary: "PONG OK",
          parseError: null,
        },
      }),
    );

    expect(summary).toBe(">[09:15:00.828] cmd=PONG src=3 tar=0 status=Ok");
  });

  it("falls back to '-' for fields the decoder could not fill", () => {
    expect(packetSummaryLine(entry())).toBe(">[09:15:00.828] cmd=- src=- tar=- status=-");
    expect(
      packetSummaryLine(
        entry({
          packet: {
            isValid: false,
            isResponse: false,
            command: "",
            status: null,
            srcId: 0,
            tarId: 0,
            payloadLength: 0,
            summary: "Invalid hex packet",
            parseError: "Not a binary hex packet",
          },
        }),
      ),
    ).toBe(">[09:15:00.828] cmd=- src=0 tar=0 status=-");
  });
});
