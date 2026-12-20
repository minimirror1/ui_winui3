import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { dateOverrideList, dateOverrideResolveConflict } from "@/ipc/dateOverride";
import { deviceReadScheduleFile, opsSendToDevice, opsSendToDeviceRange } from "@/ipc/operatingHours";
import { useNavigationRequestStore } from "@/shell/navigationRequest";
import { useDateOverrideStore } from "@/stores/dateOverride";
import { useOperatingHoursStore } from "@/stores/operatingHoursStore";
import { makeOverride, makeSnapshot } from "@/test/dateOverrideFixtures";
import { DevicePane } from "./DevicePane";

vi.mock("@/ipc/operatingHours", () => ({
  opsLoadFromServer: vi.fn(),
  opsPushToServer: vi.fn(),
  deviceReadScheduleFile: vi.fn(),
  opsSendToDevice: vi.fn(),
  opsSendToDeviceRange: vi.fn(),
  opsCompareDevice: vi.fn(),
  opsCompareDeviceRange: vi.fn(),
}));
vi.mock("@/ipc/dateOverride", () => ({ dateOverrideList: vi.fn(), dateOverrideResolveConflict: vi.fn() }));
vi.mock("@/ipc/settings", () => ({ getAppSettings: vi.fn() }));
vi.mock("@/ipc/backend", () => ({ backendGetSettings: vi.fn() }));

const SNAPSHOT = makeSnapshot({
  overrides: [
    makeOverride(),
    makeOverride({
      id: "market",
      kind: { type: "hours", openMinutes: 720, closeMinutes: 1080 },
      dateFrom: "2026-12-20",
      dateTo: "2026-12-20",
    }),
  ],
});

/** The device holds both overrides; `wednesday` also closes at another time than the server says. */
function read({ wednesday }: { wednesday: boolean }) {
  useOperatingHoursStore.setState((state) => ({
    loadStatus: "loaded",
    storeId: "s",
    schedule: { storeId: "s", storeName: "S", timezone: "Asia/Seoul", modifiedAt: null, checksum: 1, days: [] },
    currentDeviceId: 1,
    deviceRangeFrom: 1,
    deviceRangeTo: 3,
    deviceStatusBadge: "diff",
    serverDays: state.serverDays.map((day) => ({ ...day, openMinutes: 630, closeMinutes: 1320, isClosed: false })),
    deviceDays: state.deviceDays.map((day) => {
      const hours =
        day.dayKey === "FRI"
          ? { openMinutes: 0, closeMinutes: 0, isClosed: true, isDiff: true }
          : day.dayKey === "SUN"
            ? { openMinutes: 720, closeMinutes: 1080, isClosed: false, isDiff: true }
            : wednesday && day.dayKey === "WED"
              ? { openMinutes: 630, closeMinutes: 1200, isClosed: false, isDiff: true }
              : { openMinutes: 630, closeMinutes: 1320, isClosed: false, isDiff: false };
      return { ...day, ...hours, hasData: true };
    }),
  }));
}

const dayRow = (name: string) => screen.getByRole("group", { name });
const click = (name: string | RegExp) =>
  act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });

beforeEach(() => {
  vi.clearAllMocks();
  useOperatingHoursStore.getState().reset();
  useDateOverrideStore.setState({ snapshot: SNAPSHOT });
  useNavigationRequestStore.setState({ request: null });
  vi.mocked(dateOverrideList).mockResolvedValue(SNAPSHOT);
  vi.mocked(dateOverrideResolveConflict).mockResolvedValue({ id: null, error: null });
  vi.mocked(deviceReadScheduleFile).mockResolvedValue({ success: false, days: [], message: "x" } as never);
  vi.mocked(opsSendToDevice).mockResolvedValue({ deviceId: 1, success: true, checksum: 1, message: "OK" });
  vi.mocked(opsSendToDeviceRange).mockResolvedValue([]);
});

describe("the device beside the weekly schedule, under date overrides", () => {
  it("counts overrides and mismatches apart", () => {
    read({ wednesday: true });
    render(<DevicePane />);
    expect(screen.getByText("예외 적용 중 2")).toBeInTheDocument();
    expect(screen.getByText("불일치")).toHaveTextContent("불일치1");
  });

  it("is not a mismatch when only the overrides differ", () => {
    read({ wednesday: false });
    render(<DevicePane />);
    expect(screen.queryByText("불일치")).not.toBeInTheDocument();
    expect(screen.getByText("일치")).toBeInTheDocument();
  });

  it("marks override days blue with their date, and a real mismatch amber as before", () => {
    read({ wednesday: true });
    render(<DevicePane />);
    expect(dayRow("일")).toHaveAttribute("data-day-kind", "override");
    expect(dayRow("일")).toHaveTextContent("예외 12/20");
    expect(dayRow("일").style.backgroundColor).toBe("var(--ops-override-highlight)");
    expect(dayRow("금")).toHaveTextContent("휴무 · 예외 12/25");
    expect(dayRow("수")).toHaveAttribute("data-day-kind", "diff");
    expect(dayRow("수")).toHaveTextContent("마감 다름");
    expect(dayRow("월")).toHaveAttribute("data-day-kind", "match");
  });

  it("explains it, without the dropped promise to re-apply after a send, and links to the overrides", async () => {
    read({ wednesday: false });
    render(<DevicePane />);
    const note = screen.getByText(/금·일요일 줄은 날짜별 예외가 적용 중입니다/);
    expect(note).toHaveTextContent("어떤 스케줄을 적용할지 먼저 묻습니다");
    expect(note).not.toHaveTextContent("다시 적용합니다");
    await click("날짜별 예외 보기");
    expect(useNavigationRequestStore.getState().request?.to).toBe("/setup/hours?view=overrides");
  });

  it("says nothing of overrides for a device without one", () => {
    useDateOverrideStore.setState({ snapshot: makeSnapshot() });
    read({ wednesday: true });
    render(<DevicePane />);
    expect(screen.queryByText(/예외/)).not.toBeInTheDocument();
    expect(screen.getByText("불일치")).toHaveTextContent("불일치3");
  });
});

describe("sending to it", () => {
  const dialog = () => within(screen.getByRole("dialog"));

  it("asks which schedule wins before anything is written, then sends once", async () => {
    read({ wednesday: false });
    render(<DevicePane />);
    await click("이 장치에 보내기");
    expect(dialog().getByText("장치에 날짜별 예외가 적용 중입니다")).toBeInTheDocument();
    expect(opsSendToDevice).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.click(dialog().getByRole("button", { name: "선택한 방식으로 보내기" }));
    });
    await waitFor(() => expect(opsSendToDevice).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(dateOverrideResolveConflict).toHaveBeenCalledWith("keepOverrides", [1], ["xmas", "market"], expect.any(Array));
  });

  it("Esc sends nothing and gives focus back to the button", async () => {
    read({ wednesday: false });
    render(<DevicePane />);
    await click("이 장치에 보내기");
    await act(async () => {
      fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(opsSendToDevice).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "이 장치에 보내기" })).toHaveFocus();
  });

  it("전체 전송 asks it instead of the usual confirm", async () => {
    read({ wednesday: false });
    render(<DevicePane />);
    await click("전체 전송");
    expect(dialog().getByText("장치 3대에 날짜별 예외가 적용 중입니다")).toBeInTheDocument();
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(opsSendToDeviceRange).not.toHaveBeenCalled();
  });
});
