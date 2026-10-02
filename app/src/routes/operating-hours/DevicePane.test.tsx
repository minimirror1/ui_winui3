import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { useOperatingHoursStore } from "@/stores/operatingHoursStore";
import { OPS_DAY_META } from "./dayMeta";
import { DevicePane } from "./DevicePane";

vi.mock("@/ipc/operatingHours", () => ({
  opsLoadFromServer: vi.fn(),
  opsPushToServer: vi.fn(),
  deviceGetOperatingHours: vi.fn(),
  opsSendToDevice: vi.fn(),
  opsSendToDeviceRange: vi.fn(),
  opsCompareDevice: vi.fn(),
  opsCompareDeviceRange: vi.fn(),
}));

vi.mock("@/ipc/settings", () => ({ getAppSettings: vi.fn() }));
vi.mock("@/ipc/backend", () => ({ backendGetSettings: vi.fn() }));

/**
 * `OpsDiffHighlightConverter` parity (Phase 30) — `OperatingHoursSyncPage.xaml` binds `DiffHighlight`
 * on each day row's `Background`, not on the text foreground, so only the row background is covered
 * here.
 */
describe("DevicePane — diff day row highlight (OpsDiffHighlightConverter parity)", () => {
  beforeEach(() => {
    useOperatingHoursStore.getState().reset();
  });

  it("highlights a diff day row with the 45/255-alpha token, not Tailwind bg-[#fbbf24]/20", () => {
    const deviceDays = OPS_DAY_META.map((meta) => ({
      dayKey: meta.key,
      openMinutes: 540,
      closeMinutes: 1320,
      isClosed: false,
      hasData: true,
      isDiff: meta.key === "MON",
    }));
    useOperatingHoursStore.setState({ deviceDays });

    const { container } = render(<DevicePane />);

    // MON is the first day row (Monday-first order), the only one flagged isDiff.
    const monRow = screen.getAllByText("09:00")[0].closest("div");
    expect(monRow?.style.backgroundColor).toBe("var(--ops-diff-highlight)");
    expect(container.innerHTML).not.toContain("bg-[#fbbf24]/20");
  });

  it("leaves a non-diff day row transparent", () => {
    const deviceDays = OPS_DAY_META.map((meta) => ({
      dayKey: meta.key,
      openMinutes: 540,
      closeMinutes: 1320,
      isClosed: false,
      hasData: true,
      isDiff: false,
    }));
    useOperatingHoursStore.setState({ deviceDays });

    render(<DevicePane />);

    const monRow = screen.getAllByText("09:00")[0].closest("div");
    expect(monRow?.style.backgroundColor).toBe("transparent");
  });
});
