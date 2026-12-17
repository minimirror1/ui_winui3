import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { useMemo } from "react";
import { decodePacketHex } from "@/ipc/diagnostics";
import type { PacketDecodeDto } from "@/ipc/PacketDecodeDto";
import type { PacketSummaryDto } from "@/ipc/PacketSummaryDto";
import type { SerialTrafficEntryDto } from "@/ipc/SerialTrafficEntryDto";
import { selectVisiblePackets, useSerialMonitorStore } from "@/stores/serialMonitorStore";
import { deferred } from "@/test/fixtures";
import { PacketsTab } from "./PacketsTab";

vi.mock("@/ipc/diagnostics", () => ({ decodePacketHex: vi.fn() }));

const decode = vi.mocked(decodePacketHex);

const TIMESTAMP = new Date(2026, 0, 15, 9, 15, 0, 828).getTime();

function packet(seq: number, summary: Partial<PacketSummaryDto> = {}, entry: Partial<SerialTrafficEntryDto> = {}): SerialTrafficEntryDto {
  return {
    seq,
    timestampMs: TIMESTAMP + seq,
    direction: "tx",
    line: `00 0${seq} 01 00 00`,
    packet: {
      isValid: true,
      isResponse: false,
      command: "PING",
      status: null,
      srcId: 0,
      tarId: 1,
      payloadLength: 0,
      summary: "PING REQUEST",
      parseError: null,
      ...summary,
    },
    ...entry,
  };
}

function decoded(entry: SerialTrafficEntryDto, details: string, parseError: string | null = null): PacketDecodeDto {
  return { packet: { ...entry.packet!, parseError }, details, rawHex: `RAW ${entry.line}` };
}

/** Feeds the tab the way `SerialMonitorPage` does: the store's entries through the packet filters. */
function Harness() {
  const entries = useSerialMonitorStore((state) => state.entries);
  const packetFilters = useSerialMonitorStore((state) => state.packetFilters);
  const packets = useMemo(() => selectVisiblePackets({ entries, packetFilters }), [entries, packetFilters]);
  return <PacketsTab packets={packets} />;
}

const PING = packet(1);
const PONG = packet(2, { command: "PONG", isResponse: true, status: "Ok", srcId: 1, tarId: 0 }, { direction: "rx" });
const BROKEN = packet(3, { isValid: false, command: "", srcId: 2, tarId: 0, parseError: "Cannot parse binary header" }, { direction: "rx" });

function seed(entries: SerialTrafficEntryDto[]) {
  useSerialMonitorStore.setState({ entries });
}

const list = () => screen.getByRole("log", { name: "패킷" });
const rows = () => within(list()).queryAllByRole("button");
const row = (text: RegExp) => within(list()).getByRole("button", { name: text });

beforeEach(() => {
  useSerialMonitorStore.getState().reset();
  decode.mockReset();
  // `@tanstack/react-virtual` reads the container size from these; jsdom reports 0.
  Object.defineProperty(HTMLElement.prototype, "offsetWidth", { configurable: true, value: 800 });
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", { configurable: true, value: 360 });
});

afterEach(() => {
  Reflect.deleteProperty(HTMLElement.prototype, "offsetWidth");
  Reflect.deleteProperty(HTMLElement.prototype, "offsetHeight");
});

describe("PacketsTab", () => {
  it("empty buffer: the empty line and the select prompt, no decode", () => {
    render(<Harness />);

    expect(within(list()).getByText("기록된 트래픽이 없습니다.")).toBeInTheDocument();
    expect(screen.getByText("패킷을 선택하면 디코딩 결과가 표시됩니다.")).toBeInTheDocument();
    expect(decode).not.toHaveBeenCalled();
  });

  it("lists only entries that decoded to a packet, one keyboard-reachable row each", () => {
    seed([PING, { ...packet(9), packet: null, line: "plain text" }, PONG]);
    render(<Harness />);

    expect(rows().map((r) => r.getAttribute("title"))).toEqual([
      expect.stringContaining("cmd=PING src=0 tar=1"),
      expect.stringContaining("cmd=PONG src=1 tar=0 status=Ok"),
    ]);
    expect(rows()[0]).toHaveAccessibleName("송신 09:15:00.829 PING 0 1 -");
    expect(rows()[1]).toHaveAccessibleName("수신 09:15:00.830 PONG 1 0 Ok");
    for (const r of rows()) {
      expect(r.tagName).toBe("BUTTON");
      expect(r).not.toHaveAttribute("tabindex", "-1");
      expect(r).toHaveAttribute("aria-pressed", "false");
    }
  });

  it("selecting a row marks it and shows its decoded details and raw bytes", async () => {
    seed([PING, PONG]);
    decode.mockResolvedValue(decoded(PONG, "cmd=PONG\nstatus=Ok"));
    render(<Harness />);

    fireEvent.click(row(/PONG/));

    expect(row(/PONG/)).toHaveAttribute("aria-pressed", "true");
    expect(row(/PING/)).toHaveAttribute("aria-pressed", "false");
    expect(decode).toHaveBeenCalledWith(PONG.line);
    expect(await screen.findByText(/cmd=PONG\s+status=Ok/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "디코딩 결과" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "원시 바이트" })).toBeInTheDocument();
    expect(screen.getByText(`RAW ${PONG.line}`)).toBeInTheDocument();
    expect(screen.queryByText("패킷을 선택하면 디코딩 결과가 표시됩니다.")).not.toBeInTheDocument();
  });

  it("shows the line itself until the decode answers, and keeps it if the decode fails", async () => {
    seed([PING]);
    const pending = deferred<PacketDecodeDto>();
    decode.mockReturnValue(pending.promise);
    render(<Harness />);

    fireEvent.click(row(/PING/));
    expect(screen.getByText(PING.line, { selector: "pre" })).toBeInTheDocument();
    await act(async () => pending.reject(new Error("decode failed")));

    expect(screen.getByText(PING.line, { selector: "pre" })).toBeInTheDocument();
  });

  it("switching rows never shows the previous row's decode under the new one", async () => {
    seed([PING, PONG]);
    const pongDecode = deferred<PacketDecodeDto>();
    decode.mockResolvedValueOnce(decoded(PING, "cmd=PING details")).mockReturnValueOnce(pongDecode.promise);
    render(<Harness />);
    fireEvent.click(row(/PING/));
    expect(await screen.findByText("cmd=PING details")).toBeInTheDocument();

    fireEvent.click(row(/PONG/));

    // While PONG's decode is on its way: nothing of PING's, PONG's own bytes as the raw view.
    expect(screen.queryByText("cmd=PING details")).not.toBeInTheDocument();
    expect(screen.queryByText(`RAW ${PING.line}`)).not.toBeInTheDocument();
    expect(screen.getByText(PONG.line, { selector: "pre" })).toBeInTheDocument();
    await act(async () => pongDecode.resolve(decoded(PONG, "cmd=PONG details")));
    expect(screen.getByText("cmd=PONG details")).toBeInTheDocument();
  });

  it("a slow decode for a row left behind does not overwrite the current one", async () => {
    seed([PING, PONG]);
    const pingDecode = deferred<PacketDecodeDto>();
    decode.mockReturnValueOnce(pingDecode.promise).mockResolvedValueOnce(decoded(PONG, "cmd=PONG details"));
    render(<Harness />);

    fireEvent.click(row(/PING/));
    fireEvent.click(row(/PONG/));
    expect(await screen.findByText("cmd=PONG details")).toBeInTheDocument();
    await act(async () => pingDecode.resolve(decoded(PING, "cmd=PING details")));

    expect(screen.getByText("cmd=PONG details")).toBeInTheDocument();
    expect(screen.queryByText("cmd=PING details")).not.toBeInTheDocument();
  });

  it("a frame that failed to decode shows its parse error above the details", async () => {
    seed([BROKEN]);
    decode.mockResolvedValue(decoded(BROKEN, "", "Cannot parse binary header"));
    render(<Harness />);

    fireEvent.click(row(/⚠/));

    expect(await screen.findByText("Cannot parse binary header", { selector: "p" })).toBeInTheDocument();
  });

  it("puts the filters in one toolbar card and the rows under a column header on the list card", () => {
    seed([PING]);
    render(<Harness />);

    const filters = screen.getByRole("group", { name: "패킷 필터" });
    for (const name of ["방향", "송신 ID", "수신 ID", "명령", "상태"]) {
      expect(within(filters).getByRole("combobox", { name })).toHaveClass("h-8!");
    }
    const toolbar = filters.parentElement!;
    expect(toolbar).toHaveClass("bg-card", "shadow-surface", "flex-wrap");
    expect(within(toolbar).getByText("파싱 오류:")).toBeInTheDocument();
    expect(within(toolbar).getByRole("switch", { name: "오류만" })).toBeInTheDocument();

    const card = list().parentElement!;
    expect(card).toHaveClass("bg-card", "shadow-surface");
    expect(card.firstElementChild).toHaveTextContent("방향시간명령송신수신상태");
    expect(list()).not.toContainElement(within(card).getByText("시간"));
  });

  it("counts parse errors across the buffer", () => {
    seed([PING, BROKEN, packet(4, { parseError: "bad crc" })]);
    render(<Harness />);

    expect(screen.getByText("파싱 오류:").nextElementSibling).toHaveTextContent("2");
  });

  it("the filter dropdowns offer only what has been seen", () => {
    seed([PING, PONG, BROKEN]);
    render(<Harness />);

    const values = (name: string) =>
      within(screen.getByRole("combobox", { name })).getAllByRole("option").map((o) => o.textContent);
    expect(values("송신 ID")).toEqual(["전체", "0", "1", "2"]);
    expect(values("수신 ID")).toEqual(["전체", "0", "1"]);
    // A frame with no command adds no blank entry.
    expect(values("명령")).toEqual(["전체", "PING", "PONG"]);
    expect(values("방향")).toEqual(["전체", "↑ 송신", "↓ 수신"]);
  });

  it("each filter narrows the rows; the 오류만 switch keeps only failed frames", () => {
    seed([PING, PONG, BROKEN]);
    render(<Harness />);
    const pick = (name: string, value: string) => fireEvent.change(screen.getByRole("combobox", { name }), { target: { value } });

    pick("방향", "rx");
    expect(rows()).toHaveLength(2);
    pick("방향", "all");

    pick("송신 ID", "1");
    expect(rows().map((r) => r.textContent)).toEqual([expect.stringContaining("PONG")]);
    pick("송신 ID", "all");

    pick("명령", "PING");
    expect(rows().map((r) => r.textContent)).toEqual([expect.stringContaining("PING")]);
    pick("명령", "all");

    pick("상태", "ok");
    expect(rows().map((r) => r.textContent)).toEqual([expect.stringContaining("PONG")]);
    pick("상태", "all");

    fireEvent.click(screen.getByRole("switch", { name: "오류만" }));
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toHaveTextContent("⚠");
  });

  it("filtering the selected row away drops its detail back to the prompt", async () => {
    seed([PING, PONG]);
    decode.mockResolvedValue(decoded(PING, "cmd=PING details"));
    render(<Harness />);
    fireEvent.click(row(/PING/));
    expect(await screen.findByText("cmd=PING details")).toBeInTheDocument();

    fireEvent.change(screen.getByRole("combobox", { name: "방향" }), { target: { value: "rx" } });

    expect(screen.getByText("패킷을 선택하면 디코딩 결과가 표시됩니다.")).toBeInTheDocument();
    expect(screen.queryByText("cmd=PING details")).not.toBeInTheDocument();
  });

  it("a 5,000-packet buffer mounts only a window of rows", () => {
    seed(Array.from({ length: 5_000 }, (_, i) => packet(i + 1)));
    render(<Harness />);

    expect(rows().length).toBeGreaterThan(0);
    expect(rows().length).toBeLessThan(100);
  });
});
