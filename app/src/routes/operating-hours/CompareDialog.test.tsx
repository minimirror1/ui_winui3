import { beforeEach, describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { OperatingHoursCompareResultDto } from "@/ipc/OperatingHoursCompareResultDto";
import { useOperatingHoursStore } from "@/stores/operatingHoursStore";
import { CompareDialog } from "./CompareDialog";

describe("CompareDialog", () => {
  beforeEach(() => {
    useOperatingHoursStore.getState().reset();
  });

  it("renders nothing when closed", () => {
    render(<CompareDialog />);
    expect(screen.queryByText("닫기")).not.toBeInTheDocument();
  });

  it("shows match/diff/error stat counts and the batch footer", () => {
    const results: OperatingHoursCompareResultDto[] = [
      { deviceId: 1, status: "match", days: [], message: "OK" },
      { deviceId: 2, status: "diff", days: [], message: "OK" },
      { deviceId: 3, status: "error", days: [], message: "GET_OPERATE_TIME failed." },
    ];
    useOperatingHoursStore.setState({ compareOpen: true, compareIsBatch: true, compareResults: results });

    render(<CompareDialog />);

    expect(screen.getByText("장치 비교 결과 (일괄)")).toBeInTheDocument();
    expect(screen.getByText("1 / 3 일치 · 1 불일치 · 1 응답없음")).toBeInTheDocument();
  });

  it("expands a diff device to show its per-day diff table, with minute-based diff fields", () => {
    const results: OperatingHoursCompareResultDto[] = [
      {
        deviceId: 7,
        status: "diff",
        message: "OK",
        days: [
          {
            dayOfWeek: "MON",
            hasDeviceData: true,
            serverOpenMinutes: 540,
            serverCloseMinutes: 1320,
            serverIsClosed: false,
            deviceOpenMinutes: 600,
            deviceCloseMinutes: 1320,
            deviceIsClosed: false,
            isDiff: true,
            diffFields: ["open"],
          },
        ],
      },
    ];
    useOperatingHoursStore.setState({ compareOpen: true, compareIsBatch: false, compareResults: results });

    render(<CompareDialog />);

    // Single-device diff auto-expands (`IsExpanded` seeded from `status === "diff"`).
    const serverCell = screen.getByText("09:00 – 22:00");
    const deviceCell = screen.getByText("10:00 – 22:00");
    expect(serverCell).toBeInTheDocument();
    expect(deviceCell).toBeInTheDocument();
    expect(screen.getByText("오픈")).toBeInTheDocument();

    // OpsDiffDayTextBrushConverter — diff day → amber text on both server/device columns.
    expect(serverCell.style.color).toBe("var(--ops-diff)");
    expect(deviceCell.style.color).toBe("var(--ops-diff)");

    // OpsDiffHighlightConverter — diff day row background uses the 45/255-alpha token, not Tailwind `/20`.
    const dayRow = serverCell.closest("div");
    expect(dayRow?.style.backgroundColor).toBe("var(--ops-diff-highlight)");
    expect(dayRow?.className ?? "").not.toContain("bg-[#fbbf24]/20");
  });

  it("toggles a row's expansion on click", () => {
    const results: OperatingHoursCompareResultDto[] = [
      {
        deviceId: 1,
        status: "match",
        message: "OK",
        days: [
          {
            dayOfWeek: "MON",
            hasDeviceData: true,
            serverOpenMinutes: 540,
            serverCloseMinutes: 1320,
            serverIsClosed: false,
            deviceOpenMinutes: 540,
            deviceCloseMinutes: 1320,
            deviceIsClosed: false,
            isDiff: false,
            diffFields: [],
          },
        ],
      },
    ];
    useOperatingHoursStore.setState({ compareOpen: true, compareIsBatch: false, compareResults: results });

    render(<CompareDialog />);

    // Match rows start collapsed.
    expect(screen.queryByText("09:00 – 22:00")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /#001/ }));
    // Server and device columns both show the matching value.
    const matchCells = screen.getAllByText("09:00 – 22:00");
    expect(matchCells).toHaveLength(2);

    // Non-diff day → muted text and transparent row background (no highlight).
    expect(matchCells[0].style.color).toBe("var(--ops-diff-muted)");
    expect(matchCells[1].style.color).toBe("var(--ops-diff-muted)");
    expect(matchCells[0].closest("div")?.style.backgroundColor).toBe("transparent");
  });
});
