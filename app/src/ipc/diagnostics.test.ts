import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import {
  decodePacketHex,
  trafficComRawSetCapture,
  trafficExportLog,
  trafficRecord,
  trafficSerialSnapshot,
} from "./diagnostics";
import type { PacketDecodeDto } from "./PacketDecodeDto";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const invokeMock = vi.mocked(invoke);

/** What `decode_packet_hex` returns for a PING request — `BinaryPacketDecoder.DecodeHex`'s shape. */
const PING_DECODE: PacketDecodeDto = {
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
  details: "command=PING\nsrc_id=0\ntar_id=1",
  rawHex: "00 01 01 00 00",
};

describe("diagnostics IPC", () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it("decodes a captured frame through the acc-protocol decoder", async () => {
    invokeMock.mockResolvedValue(PING_DECODE);

    const decoded = await decodePacketHex("00 01 01 00 00");

    expect(invokeMock).toHaveBeenCalledWith("decode_packet_hex", { hex: "00 01 01 00 00" });
    expect(decoded.packet.command).toBe("PING");
    expect(decoded.packet.parseError).toBeNull();
    expect(decoded.details).toContain("command=PING");
    expect(decoded.rawHex).toBe("00 01 01 00 00");
  });

  it("surfaces an undecodable frame as a parse error rather than a rejection", async () => {
    invokeMock.mockResolvedValue({
      packet: { ...PING_DECODE.packet, isValid: false, command: "", parseError: "empty packet" },
      details: "",
      rawHex: "",
    } satisfies PacketDecodeDto);

    const decoded = await decodePacketHex("");

    expect(decoded.packet.parseError).toBe("empty packet");
  });

  it("loads the serial ring buffer with its counters", async () => {
    invokeMock.mockResolvedValue({ entries: [], counts: { tx: 2, rx: 3, total: 5 } });

    const snapshot = await trafficSerialSnapshot();

    expect(invokeMock).toHaveBeenCalledWith("traffic_serial_snapshot");
    expect(snapshot.counts.total).toBe(5);
  });

  it("passes the camelCase argument names the Rust commands declare", async () => {
    invokeMock.mockResolvedValue(undefined);

    await trafficComRawSetCapture(true);
    await trafficRecord("rx", "7E 00 10");
    await trafficExportLog("/tmp/serial.log", "line");

    expect(invokeMock).toHaveBeenNthCalledWith(1, "traffic_comraw_set_capture", { enabled: true });
    expect(invokeMock).toHaveBeenNthCalledWith(2, "traffic_record", {
      direction: "rx",
      line: "7E 00 10",
    });
    expect(invokeMock).toHaveBeenNthCalledWith(3, "traffic_export_log", {
      path: "/tmp/serial.log",
      content: "line",
    });
  });
});
