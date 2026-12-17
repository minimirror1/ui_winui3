import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { SerialMonitorPage } from "./SerialMonitorPage";
import { FLUSH_INTERVAL_MS, useSerialMonitorStore } from "@/stores/serialMonitorStore";
import type { SerialTrafficBatch } from "@/ipc/SerialTrafficBatch";

/** Flushes the rejected snapshot/listen IPC calls (no Tauri backend in tests). */
async function flushIpc() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

const PING_BATCH: SerialTrafficBatch = {
  entries: [
    {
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
    },
  ],
  counts: { tx: 1, rx: 0, total: 1 },
};

const PING_PONG_BATCH: SerialTrafficBatch = {
  entries: [
    {
      seq: 1,
      timestampMs: new Date(2026, 0, 15, 9, 15, 0, 828).getTime(),
      direction: "tx",
      line: "00 01 01 00 00",
      packet: null,
    },
    {
      seq: 2,
      timestampMs: new Date(2026, 0, 15, 9, 15, 1, 0).getTime(),
      direction: "rx",
      line: "00 02 01 00 01",
      packet: null,
    },
  ],
  counts: { tx: 1, rx: 1, total: 2 },
};

describe("SerialMonitorPage", () => {
  beforeEach(() => {
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
      configurable: true,
      value: 360,
    });
    Object.defineProperty(HTMLElement.prototype, "offsetWidth", { configurable: true, value: 800 });
    useSerialMonitorStore.getState().reset();
  });

  // No `reset()` here: Testing Library's auto-cleanup unmounts after this hook runs, so touching
  // the store now would be a state update on a still-mounted page. The page's own unmount effect
  // resets it (`useSerialTrafficEvents`).
  afterEach(() => {
    Reflect.deleteProperty(HTMLElement.prototype, "offsetHeight");
    Reflect.deleteProperty(HTMLElement.prototype, "offsetWidth");
  });

  it("opens on the Serial tab with an empty log and live counters", async () => {
    render(<SerialMonitorPage />);
    await flushIpc();

    expect(screen.getByRole("tab", { name: "시리얼" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("기록된 트래픽이 없습니다.")).toBeInTheDocument();
    const liveBadge = screen.getByText("실시간");
    expect(liveBadge.className).toContain("text-[var(--conn-success-fg)]");
    expect(liveBadge.className).not.toContain("142_71");
    expect(screen.getByText("Total")).toHaveTextContent("Total 0");
    expect(screen.getByRole("button", { name: "일시정지" })).toBeInTheDocument();
  });

  it("labels the panel with its tab and follows the arrow keys", async () => {
    render(<SerialMonitorPage />);
    await flushIpc();

    expect(screen.getByRole("tabpanel", { name: "시리얼" })).toBeInTheDocument();
    const serial = screen.getByRole("tab", { name: "시리얼" });
    serial.focus();
    fireEvent.keyDown(serial, { key: "ArrowRight" });

    expect(screen.getByRole("tab", { name: "패킷" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel", { name: "패킷" })).toBeInTheDocument();
  });

  it("renders a flushed batch in the Serial tab", async () => {
    vi.useFakeTimers();
    try {
      render(<SerialMonitorPage />);

      act(() => {
        useSerialMonitorStore.getState().queueSerial(PING_BATCH);
        vi.advanceTimersByTime(FLUSH_INTERVAL_MS);
      });

      expect(screen.getByText("00 01 01 00 00")).toBeInTheDocument();
      expect(screen.getByText("09:15:00.828")).toBeInTheDocument();
      expect(screen.getByText("↑")).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("selects a serial row on click and enables Copy selected only then", async () => {
    vi.useFakeTimers();
    try {
      render(<SerialMonitorPage />);
      act(() => {
        useSerialMonitorStore.getState().queueSerial(PING_BATCH);
        vi.advanceTimersByTime(FLUSH_INTERVAL_MS);
      });

      const copySelectedButton = screen.getByRole("button", { name: "선택 복사" });
      expect(copySelectedButton).toBeDisabled();

      fireEvent.click(screen.getByRole("button", { name: /00 01 01 00 00/ }));

      expect(copySelectedButton).not.toBeDisabled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("switches to the Packets tab and shows the decoded summary row", async () => {
    vi.useFakeTimers();
    try {
      render(<SerialMonitorPage />);
      act(() => {
        useSerialMonitorStore.getState().queueSerial(PING_BATCH);
        vi.advanceTimersByTime(FLUSH_INTERVAL_MS);
      });

      fireEvent.click(screen.getByRole("tab", { name: "패킷" }));

      expect(screen.getByLabelText("방향")).toBeInTheDocument();
      expect(screen.getByLabelText("명령")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "송신 09:15:00.828 PING 0 1 -" })).toHaveAttribute(
        "title",
        ">[09:15:00.828] cmd=PING src=0 tar=1 status=-",
      );
      expect(screen.getByText("패킷을 선택하면 디코딩 결과가 표시됩니다.")).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("holds new entries while paused and shows them on resume", async () => {
    vi.useFakeTimers();
    try {
      render(<SerialMonitorPage />);

      fireEvent.click(screen.getByRole("button", { name: "일시정지" }));
      expect(screen.getByText("● 일시정지")).toBeInTheDocument();

      act(() => {
        useSerialMonitorStore.getState().queueSerial(PING_BATCH);
        vi.advanceTimersByTime(FLUSH_INTERVAL_MS * 4);
      });
      expect(screen.queryByText("00 01 01 00 00")).not.toBeInTheDocument();
      // The counters keep moving even while the list is frozen.
      expect(screen.getByText("TX")).toHaveTextContent("TX 1");
      expect(screen.getByText("Total")).toHaveTextContent("Total 1");

      fireEvent.click(screen.getByRole("button", { name: "재개" }));

      expect(screen.getByText("00 01 01 00 00")).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("moves the search hit with Enter and Shift+Enter", async () => {
    vi.useFakeTimers();
    try {
      render(<SerialMonitorPage />);
      act(() => {
        useSerialMonitorStore.getState().queueSerial(PING_PONG_BATCH);
        vi.advanceTimersByTime(FLUSH_INTERVAL_MS);
      });

      const searchInput = screen.getByLabelText("검색");
      fireEvent.change(searchInput, { target: { value: "01" } });

      fireEvent.keyDown(searchInput, { key: "Enter" });
      expect(useSerialMonitorStore.getState().selectedSeq).toBe(1);

      fireEvent.keyDown(searchInput, { key: "Enter" });
      expect(useSerialMonitorStore.getState().selectedSeq).toBe(2);

      fireEvent.keyDown(searchInput, { key: "Enter", shiftKey: true });
      expect(useSerialMonitorStore.getState().selectedSeq).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("starts COM raw capture off, as the tap does", async () => {
    render(<SerialMonitorPage />);
    await flushIpc();

    fireEvent.click(screen.getByRole("tab", { name: "원시 데이터 (COM)" }));

    expect(screen.getByText("Raw 캡처 꺼짐")).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Raw 캡처 켜짐" })).toHaveAttribute(
      "aria-checked",
      "false",
    );
  });
});
