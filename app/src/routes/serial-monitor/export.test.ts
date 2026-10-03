import { describe, expect, it } from "vitest";
import type { SerialTrafficEntryDto } from "@/ipc/SerialTrafficEntryDto";
import { buildExportText, formatPacketForExport, type PacketDetail } from "./export";

function entry(overrides: Partial<SerialTrafficEntryDto> = {}): SerialTrafficEntryDto {
  return {
    seq: 1,
    timestampMs: new Date(2026, 0, 15, 9, 15, 0, 828).getTime(),
    direction: "tx",
    line: "00 01 01 00 00",
    packet: {
      isValid: true,
      isResponse: false,
      command: "PING",
      status: null,
      srcId: 0,
      tarId: 1,
      payloadLength: 0,
      summary: "PING REQUEST (PING REQUEST)",
      parseError: null,
    },
    ...overrides,
  };
}

const SUMMARY_LINE = ">[09:15:00.828] cmd=PING src=0 tar=1 status=-";

describe("formatPacketForExport", () => {
  it("renders the summary, the decoded detail block, and the raw hex when a detail is supplied", () => {
    const detail: PacketDetail = { details: "cmd=PING\nsrc=0\ntar=1", rawHex: "00 01 01 00 00" };

    expect(formatPacketForExport(entry(), detail)).toBe(
      [SUMMARY_LINE, "cmd=PING\nsrc=0\ntar=1", "Raw: 00 01 01 00 00"].join("\n"),
    );
  });

  it("falls back to the packet summary and the row's own hex without a detail", () => {
    expect(formatPacketForExport(entry())).toBe(
      [SUMMARY_LINE, "PING REQUEST (PING REQUEST)", "Raw: 00 01 01 00 00"].join("\n"),
    );
  });

  it("prefers parseError over summary in the fallback", () => {
    const withError = entry({
      packet: {
        isValid: false,
        isResponse: false,
        command: "",
        status: null,
        srcId: 0,
        tarId: 0,
        payloadLength: 0,
        summary: "PING REQUEST (PING REQUEST)",
        parseError: "bad checksum",
      },
    });

    expect(formatPacketForExport(withError)).toBe(
      [">[09:15:00.828] cmd=- src=0 tar=0 status=-", "bad checksum", "Raw: 00 01 01 00 00"].join(
        "\n",
      ),
    );
  });
});

describe("buildExportText", () => {
  it("joins the serial tab's rows with one displayLine per row", () => {
    const items = [
      entry({ seq: 1, line: "AA" }),
      entry({ seq: 2, line: "BB", direction: "rx" }),
    ];

    expect(buildExportText("serial", items)).toBe(
      [">[09:15:00.828]AA", "<[09:15:00.828]BB"].join("\n"),
    );
  });

  it("joins packets with a blank line between them and applies supplied details by seq", () => {
    const items = [entry({ seq: 1 }), entry({ seq: 2 })];
    const details = new Map<number, PacketDetail>([
      [2, { details: "cmd=PING\nsrc=0\ntar=1", rawHex: "FF" }],
    ]);

    expect(buildExportText("packets", items, details)).toBe(
      [
        [SUMMARY_LINE, "PING REQUEST (PING REQUEST)", "Raw: 00 01 01 00 00"].join("\n"),
        [SUMMARY_LINE, "cmd=PING\nsrc=0\ntar=1", "Raw: FF"].join("\n"),
      ].join("\n\n"),
    );
  });
});
