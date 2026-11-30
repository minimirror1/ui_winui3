import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import "@/i18n";
import { useOperatingHoursStore } from "@/stores/operatingHoursStore";
import { OPS_DAY_META } from "../dayMeta";
import * as serverPaneModule from "../ServerPane";
import { OPS_BULK_OPEN_KEY, ServerPane } from "../ServerPane";

vi.mock("@/ipc/operatingHours", () => ({}));

// DayTimeline is not memoised and draws once per row render, so counting its renders per day counts row renders.
const timelineRenders: string[] = [];
vi.mock("../DayTimeline", () => ({
  OPS_TIMELINE_TICKS: [0, 6, 12, 18, 24],
  DayTimeline: ({ server }: { server: { dayKey: string } }) => {
    timelineRenders.push(server.dayKey);
    return null;
  },
}));

beforeEach(() => {
  localStorage.removeItem(OPS_BULK_OPEN_KEY);
  useOperatingHoursStore.getState().reset();
  useOperatingHoursStore.setState({
    loadStatus: "loaded",
    serverDays: OPS_DAY_META.map(({ key }) => ({ dayKey: key, openMinutes: 540, closeMinutes: 1320, isClosed: false })),
  });
  timelineRenders.length = 0;
});

describe("ServerPane split (t19-c13a)", () => {
  it("keeps the module's export list", () => {
    expect(Object.keys(serverPaneModule).sort()).toEqual(["OPS_BULK_OPEN_KEY", "ServerPane"]);
    expect(OPS_BULK_OPEN_KEY).toBe("acc:opsBulkOpen");
  });

  it("composes header, bulk edit, day table and write bar as the section's five grid rows", () => {
    const { container } = render(<ServerPane />);
    const section = container.querySelector("section")!;
    expect(section.className).toContain("grid-rows-subgrid");
    expect(section.children).toHaveLength(5);
    const [header, bulk, table, writeBar] = Array.from(section.children);

    expect(header).toContainElement(screen.getByRole("heading", { name: "서버 마스터 스케줄" }));
    expect(bulk).toContainElement(screen.getByRole("status"));
    expect(bulk).toContainElement(screen.getByRole("button", { name: "여러 요일 한 번에" }));
    expect(table.className).toContain("@container");
    expect(table).toContainElement(screen.getByRole("textbox", { name: "월 오픈" }));
    expect(writeBar).toContainElement(screen.getByRole("button", { name: "서버로 전송" }));
  });

  it("re-renders only Monday's row when a time is committed in Monday's open field", () => {
    render(<ServerPane />);
    timelineRenders.length = 0;

    fireEvent.change(screen.getByRole("textbox", { name: "월 오픈" }), { target: { value: "10:15" } });

    expect(useOperatingHoursStore.getState().serverDays[0].openMinutes).toBe(615);
    expect(timelineRenders).toContain("MON");
    expect(timelineRenders).not.toContain("TUE");
  });
});
