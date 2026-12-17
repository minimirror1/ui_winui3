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
      { deviceId: 1, status: "match", days: [], message: "OK", deviceTimezoneOffsetMinutes: null, expectedTimezoneOffsetMinutes: null, timezoneOffsetMismatch: false },
      { deviceId: 2, status: "diff", days: [], message: "OK", deviceTimezoneOffsetMinutes: null, expectedTimezoneOffsetMinutes: null, timezoneOffsetMismatch: false },
      { deviceId: 3, status: "error", days: [], message: "GET_OPERATE_TIME failed.", deviceTimezoneOffsetMinutes: null, expectedTimezoneOffsetMinutes: null, timezoneOffsetMismatch: false },
    ];
    useOperatingHoursStore.setState({ compareOpen: true, compareIsBatch: true, compareResults: results });

    render(<CompareDialog />);

    expect(screen.getByText("장치 비교 결과 (일괄)")).toBeInTheDocument();
    expect(screen.getByText("1 / 3 일치 · 1 불일치 · 1 응답없음")).toBeInTheDocument();
  });

  it("colors the status chip with OpsCompareStatusToBrushConverter's solid tokens and the badge label token, not the alpha-bg/dark-text Tailwind map", () => {
    const results: OperatingHoursCompareResultDto[] = [
      { deviceId: 1, status: "match", days: [], message: "OK", deviceTimezoneOffsetMinutes: null, expectedTimezoneOffsetMinutes: null, timezoneOffsetMismatch: false },
      { deviceId: 2, status: "diff", days: [], message: "OK", deviceTimezoneOffsetMinutes: null, expectedTimezoneOffsetMinutes: null, timezoneOffsetMismatch: false },
      { deviceId: 3, status: "error", days: [], message: "GET_OPERATE_TIME failed.", deviceTimezoneOffsetMinutes: null, expectedTimezoneOffsetMinutes: null, timezoneOffsetMismatch: false },
    ];
    useOperatingHoursStore.setState({ compareOpen: true, compareIsBatch: true, compareResults: results });

    const { container } = render(<CompareDialog />);

    // The stat tiles reuse the same label text as the chip, so disambiguate via the chip's class.
    const findChip = (label: string) =>
      screen.getAllByText(label).find((el) => el.className.includes("rounded-full"))!;
    const matchChip = findChip("일치");
    const diffChip = findChip("불일치");
    const errorChip = findChip("응답 없음");

    expect(matchChip.style.backgroundColor).toBe("var(--ops-match)");
    expect(diffChip.style.backgroundColor).toBe("var(--ops-diff)");
    expect(errorChip.style.backgroundColor).toBe("var(--ops-error)");

    // White on the bright dark-theme fills was 1.7:1; --ops-status-badge-fg is paired per theme.
    for (const chip of [matchChip, diffChip, errorChip]) {
      expect(chip.style.color).toBe("var(--ops-status-badge-fg)");
      expect(chip.className).not.toContain("text-white");
    }

    expect(container.innerHTML).not.toContain("bg-[#4ade80]/20");
    expect(container.innerHTML).not.toContain("bg-[#fbbf24]/20");
    expect(container.innerHTML).not.toContain("bg-[#ef4444]/20");
  });

  it("colors the summary count numbers with opsCompareStatusBrush tokens, not the old arbitrary-hex classes", () => {
    const results: OperatingHoursCompareResultDto[] = [
      { deviceId: 1, status: "match", days: [], message: "OK", deviceTimezoneOffsetMinutes: null, expectedTimezoneOffsetMinutes: null, timezoneOffsetMismatch: false },
      { deviceId: 2, status: "diff", days: [], message: "OK", deviceTimezoneOffsetMinutes: null, expectedTimezoneOffsetMinutes: null, timezoneOffsetMismatch: false },
      { deviceId: 3, status: "error", days: [], message: "GET_OPERATE_TIME failed.", deviceTimezoneOffsetMinutes: null, expectedTimezoneOffsetMinutes: null, timezoneOffsetMismatch: false },
    ];
    useOperatingHoursStore.setState({ compareOpen: true, compareIsBatch: true, compareResults: results });

    const { container } = render(<CompareDialog />);

    // The chips reuse the same Korean labels as the summary tiles' sub-labels, so locate each
    // count node via its sibling label (`text-xs text-muted-foreground`) rather than by text,
    // since the count node's own text content is just the number.
    const findCount = (label: string) =>
      screen.getAllByText(label).find((el) => el.className.includes("muted-foreground"))!
        .previousElementSibling as HTMLElement;
    const matchCount = findCount("일치");
    const diffCount = findCount("불일치");
    const errorCount = findCount("응답 없음");

    expect(matchCount.style.color).toBe("var(--ops-match)");
    expect(diffCount.style.color).toBe("var(--ops-diff)");
    expect(errorCount.style.color).toBe("var(--ops-error)");

    expect(container.innerHTML).not.toContain("#16a34a");
    expect(container.innerHTML).not.toContain("#b45309");
    expect(container.innerHTML).not.toContain("#b91c1c");
  });

  it("expands a diff device to show its per-day diff table, with minute-based diff fields", () => {
    const results: OperatingHoursCompareResultDto[] = [
      {
        deviceId: 7,
        status: "diff",
        message: "OK",
        deviceTimezoneOffsetMinutes: 540,
        expectedTimezoneOffsetMinutes: 540,
        timezoneOffsetMismatch: false,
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

  it("shows the device/expected UTC offset line and an offset-only summary when only the offset differs", () => {
    const results: OperatingHoursCompareResultDto[] = [
      {
        deviceId: 4,
        status: "diff",
        message: "OK",
        deviceTimezoneOffsetMinutes: 480,
        expectedTimezoneOffsetMinutes: 540,
        timezoneOffsetMismatch: true,
        days: [],
      },
    ];
    useOperatingHoursStore.setState({ compareOpen: true, compareIsBatch: false, compareResults: results });

    render(<CompareDialog />);

    expect(
      screen.getByText(
        "장치 시간대 오프셋이 다릅니다 (장치 UTC+08:00 / 기대 UTC+09:00) — '이 장치에 보내기'로 다시 보내 맞추십시오.",
      ),
    ).toBeInTheDocument();
    // Row summary and single-device footer both say "offset only", never "0개 요일 차이".
    expect(screen.getAllByText("요일은 같지만 시간대 오프셋이 다릅니다")).toHaveLength(2);
    expect(screen.queryByText(/0개 요일/)).not.toBeInTheDocument();
  });

  it("renders a day the device did not report as a diff row labelled 장치 데이터 없음", () => {
    const results: OperatingHoursCompareResultDto[] = [
      {
        deviceId: 5,
        status: "diff",
        message: "OK",
        deviceTimezoneOffsetMinutes: 540,
        expectedTimezoneOffsetMinutes: 540,
        timezoneOffsetMismatch: false,
        days: [
          {
            dayOfWeek: "WED",
            hasDeviceData: false,
            serverOpenMinutes: 540,
            serverCloseMinutes: 1320,
            serverIsClosed: false,
            deviceOpenMinutes: 0,
            deviceCloseMinutes: 0,
            deviceIsClosed: false,
            isDiff: true,
            diffFields: ["missing"],
          },
        ],
      },
    ];
    useOperatingHoursStore.setState({ compareOpen: true, compareIsBatch: false, compareResults: results });

    render(<CompareDialog />);

    const label = screen.getByText("장치 데이터 없음");
    expect(label.closest("div")?.style.backgroundColor).toBe("var(--ops-diff-highlight)");
    expect(screen.getByText("—")).toBeInTheDocument();
    expect(screen.queryByText(/시간대 오프셋/)).not.toBeInTheDocument();
  });

  it("toggles a row's expansion on click", () => {
    const results: OperatingHoursCompareResultDto[] = [
      {
        deviceId: 1,
        status: "match",
        message: "OK",
        deviceTimezoneOffsetMinutes: 540,
        expectedTimezoneOffsetMinutes: 540,
        timezoneOffsetMismatch: false,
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

    fireEvent.click(screen.getByRole("button", { name: /#01/ }));
    // Server and device columns both show the matching value.
    const matchCells = screen.getAllByText("09:00 – 22:00");
    expect(matchCells).toHaveLength(2);

    // Non-diff day → muted text and transparent row background (no highlight).
    expect(matchCells[0].style.color).toBe("var(--ops-diff-muted)");
    expect(matchCells[1].style.color).toBe("var(--ops-diff-muted)");
    expect(matchCells[0].closest("div")?.style.backgroundColor).toBe("transparent");
  });
});
