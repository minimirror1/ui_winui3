import { describe, expect, it } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { TimeSyncBadge } from "./TimeSyncBadge";
import { useTimeSyncStore } from "@/stores/timeSyncStore";

async function flushIpc() {
  await act(async () => {
    await Promise.resolve();
  });
}

describe("TimeSyncBadge", () => {
  it("shows the PC-clock badge with the formatted local time (no network time service wired yet)", async () => {
    useTimeSyncStore.setState({ timeZoneId: "Asia/Seoul", now: new Date("2026-01-15T06:30:45Z") });

    render(<TimeSyncBadge />);
    await flushIpc();

    const badge = screen.getByTitle("PC 시계 사용 중");
    expect(badge).toHaveTextContent("🟡");
    expect(badge).toHaveTextContent("KR Korea");
    expect(badge).toHaveTextContent("15:30:45");
    expect(badge).toHaveTextContent("UTC+09:00");
  });
});
