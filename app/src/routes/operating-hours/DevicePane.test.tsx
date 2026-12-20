import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import i18n from "@/i18n";
import enJson from "@/i18n/en.json";
import koJson from "@/i18n/ko.json";
import {
  deviceGetOperatingHours,
  opsCompareDevice,
  opsCompareDeviceRange,
  opsLoadFromServer,
  opsSendToDevice,
  opsSendToDeviceRange,
} from "@/ipc/operatingHours";
import type { OperatingHoursDeviceReadDto } from "@/ipc/OperatingHoursDeviceReadDto";
import type { OperatingHoursLoadResultDto } from "@/ipc/OperatingHoursLoadResultDto";
import type { OperatingHoursScheduleDto } from "@/ipc/OperatingHoursScheduleDto";
import type { OperatingHoursWriteResultDto } from "@/ipc/OperatingHoursWriteResultDto";
import { intToPaddedId } from "@/lib/format";
import { useOperatingHoursStore, type OpsServerDay } from "@/stores/operatingHoursStore";
import { getTopic } from "@/manual";
import { deferred } from "@/test/fixtures";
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

/** "전체 전송" only opens its confirm dialog; this presses the dialog's send button (ko or en). */
function confirmSendAll() {
  fireEvent.click(
    within(screen.getByRole("dialog")).getByRole("button", { name: /^\d+대에 전송$|^Send to \d+ device\(s\)$/ }),
  );
}

/** What a successful load leaves in the store's `schedule` — Mon–Fri 09:00–22:00, weekend closed. */
const LOADED_SCHEDULE: OperatingHoursScheduleDto = {
  storeId: "store-1",
  storeName: "Store One",
  timezone: "Asia/Seoul",
  modifiedAt: null,
  checksum: 123,
  days: [
    ...["MON", "TUE", "WED", "THU", "FRI"].map((dayOfWeek) => ({
      dayOfWeek,
      openMinutes: 540,
      closeMinutes: 1320,
    })),
    ...["SAT", "SUN"].map((dayOfWeek) => ({ dayOfWeek, openMinutes: 0, closeMinutes: 0 })),
  ],
};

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

/** S12 — a device time reads like the server row's time input beside it, not as its raw "HH:mm" value. */
describe("DevicePane — device times in the UI language's clock format", () => {
  const deviceDays = OPS_DAY_META.map((meta) => ({
    dayKey: meta.key,
    openMinutes: 540,
    closeMinutes: 1320,
    isClosed: meta.key === "SUN",
    hasData: true,
    isDiff: false,
  }));

  beforeEach(() => {
    useOperatingHoursStore.getState().reset();
  });

  afterEach(async () => {
    await act(async () => {
      await i18n.changeLanguage("ko");
    });
  });

  it("shows 24-hour times in Korean — like the 24-hour field beside it — and none on the closed day", () => {
    useOperatingHoursStore.setState({ deviceDays });

    render(<DevicePane />);

    expect(screen.getAllByText("09:00")).toHaveLength(6);
    expect(screen.getAllByText("22:00")).toHaveLength(6);
    expect(screen.queryByText(/오전|오후/)).not.toBeInTheDocument();
  });

  it("shows the same 24-hour times in English, no AM/PM", async () => {
    await act(async () => {
      await i18n.changeLanguage("en");
    });
    useOperatingHoursStore.setState({ deviceDays });

    render(<DevicePane />);

    expect(screen.getAllByText("09:00")).toHaveLength(6);
    expect(screen.getAllByText("22:00")).toHaveLength(6);
    expect(screen.queryByText(/\b[AP]M\b/)).not.toBeInTheDocument();
  });
});

describe("DevicePane — empty state before the first read (sched-audit S10)", () => {
  beforeEach(() => {
    useOperatingHoursStore.getState().reset();
  });

  afterEach(async () => {
    await act(async () => {
      await i18n.changeLanguage("ko");
    });
  });

  it("says the device is not read yet and names the re-read button, which it describes", () => {
    render(<DevicePane />);

    const hint = screen.getByText("아직 읽지 않았습니다 · ‘다시 읽기’를 누르십시오");
    expect(screen.getByRole("button", { name: "장치 값 다시 읽기" })).toHaveAttribute("aria-describedby", hint.id);
    // The placeholder rows stay for alignment with the server table, dimmed under the hint.
    expect(screen.getAllByText("--:--")).toHaveLength(14);
    expect(screen.getAllByText("--:--")[0].closest(".opacity-40")).not.toBeNull();
  });

  it("says it in English too", async () => {
    await act(async () => {
      await i18n.changeLanguage("en");
    });

    render(<DevicePane />);

    expect(screen.getByText("Not read yet · press “Re-read”")).toBeInTheDocument();
  });

  it("drops the hint once the device has been read, and while a read is in flight", () => {
    useOperatingHoursStore.setState({ deviceReading: true });
    const { rerender } = render(<DevicePane />);
    expect(screen.queryByText(/아직 읽지 않았습니다/)).not.toBeInTheDocument();

    useOperatingHoursStore.setState({
      deviceReading: false,
      deviceStatusBadge: "ok",
      deviceDays: OPS_DAY_META.map((meta) => ({
        dayKey: meta.key,
        openMinutes: 540,
        closeMinutes: 1320,
        isClosed: false,
        hasData: true,
        isDiff: false,
      })),
    });
    rerender(<DevicePane />);

    expect(screen.queryByText(/아직 읽지 않았습니다/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "장치 값 다시 읽기" })).not.toHaveAttribute("aria-describedby");
    expect(screen.getAllByText("09:00")[0].closest(".opacity-40")).toBeNull();
  });

  it("drops the hint after a failed read — the read error says what happened instead", () => {
    useOperatingHoursStore.setState({ deviceStatusBadge: "err", deviceReadError: "noResponse" });

    render(<DevicePane />);

    expect(screen.queryByText(/아직 읽지 않았습니다/)).not.toBeInTheDocument();
  });
});

/**
 * `OpsDeviceStatusBadgeToBrushConverter` parity (Phase 33) — solid token background, not the
 * alpha-bg Tailwind map `BADGE_CLASS` used to render. The label is no longer white (sched-audit
 * S7: 1.7:1 on green/amber): black on the solid fills, the theme foreground on the idle one.
 */
describe("DevicePane — status badge (OpsDeviceStatusBadgeToBrushConverter parity)", () => {
  beforeEach(() => {
    useOperatingHoursStore.getState().reset();
  });

  it.each([
    ["idle", "var(--ops-idle)", "hsl(var(--foreground))"],
    ["ok", "var(--ops-match)", "var(--ops-status-badge-fg)"],
    ["diff", "var(--ops-diff)", "var(--ops-status-badge-fg)"],
    ["err", "var(--ops-error)", "var(--ops-status-badge-fg)"],
  ] as const)("colors the %s badge with %s and %s text", (deviceStatusBadge, expectedToken, expectedText) => {
    useOperatingHoursStore.setState({ deviceStatusBadge });

    const { container } = render(<DevicePane />);

    const badge = container.querySelector(".rounded-full");
    expect(badge).not.toBeNull();
    expect((badge as HTMLElement).style.backgroundColor).toBe(expectedToken);
    expect((badge as HTMLElement).style.color).toBe(expectedText);
    expect((badge as HTMLElement).className).not.toContain("text-white");

    expect(container.innerHTML).not.toContain("bg-[#4ade80]/20");
    expect(container.innerHTML).not.toContain("bg-[#fbbf24]/20");
    expect(container.innerHTML).not.toContain("bg-[#ef4444]/20");
  });
});

/**
 * Panel edge — the Phase 42 blue top accent (`OpsDevicePanelBorderBrush`) is gone since t19-c9a; the pane
 * divides from the server pane with the neutral --border, and never with a light-only hex literal.
 */
describe("DevicePane — panel edge", () => {
  beforeEach(() => {
    useOperatingHoursStore.getState().reset();
  });

  it("draws a neutral --border edge, no coloured accent (t19-c9a: grey normal, colour only for abnormal)", () => {
    const { container } = render(<DevicePane />);

    const section = container.querySelector("section");
    expect(section?.className).toContain("border-border");
    expect(section?.className).not.toContain("panel-border");
    expect(section?.className).not.toContain("#60a5fa");
  });
});

/**
 * `OpsDeviceAccentBrush` parity (Phase 43) — the DEVICE caption chip and the send-to-current-device
 * button foreground must come from the theme-aware accent token.
 */
describe("DevicePane — accent token (OpsDeviceAccentBrush parity)", () => {
  beforeEach(() => {
    useOperatingHoursStore.getState().reset();
  });

  // The chip background is always dark (--ops-device-chip-bg), so its caption uses
  // --ops-device-chip-fg: the light accent read 2.6:1 there (test/theme-contrast.test.ts).
  it("colors the DEVICE caption chip with --ops-device-chip-fg", () => {
    render(<DevicePane />);

    expect(screen.getByText("장치").className).toContain("text-[var(--ops-device-chip-fg)]");
  });
});

/**
 * Button hierarchy (sched-audit S6) — one primary button per card: "이 장치에 보내기" is the default
 * (filled primary) button; "전체 전송" and both compare buttons are neutral outlines. The WinUI
 * send fills (`--ops-device-send-*-bg`, dark blocks in the light theme too, send-all brighter than
 * send-one) and Compare-all's warning color (on a read-only action) are gone.
 */
describe("DevicePane — button hierarchy (sched-audit S6)", () => {
  beforeEach(() => {
    useOperatingHoursStore.getState().reset();
  });

  it("makes send-to-current-device the one primary button", () => {
    render(<DevicePane />);

    const className = screen.getByRole("button", { name: /이 장치에 보내기$/ }).className;
    expect(className).toContain("bg-primary");
    expect(className).not.toContain("ops-device-send");
  });

  it.each([/전체 전송$/, /이 장치와 비교$/, /전체 비교$/])("leaves %s a neutral outline", (name) => {
    render(<DevicePane />);

    const className = screen.getByRole("button", { name }).className;
    expect(className).toContain("border-border");
    expect(className).not.toContain("bg-primary");
    expect(className).not.toContain("ops-device-send");
    expect(className).not.toContain("ops-warning");
  });
});

/**
 * Static XAML Border Background literal parity (Phase 52) — the DEVICE caption chip background
 * must come from --ops-device-chip-bg instead of a hardcoded Tailwind hex.
 */
describe("DevicePane — chip background token (OperatingHoursSyncPage.xaml:373 Border Background parity)", () => {
  beforeEach(() => {
    useOperatingHoursStore.getState().reset();
  });

  it("colors the DEVICE caption chip background with --ops-device-chip-bg", () => {
    render(<DevicePane />);

    const className = screen.getByText("장치").className;
    expect(className).toContain("bg-[var(--ops-device-chip-bg)]");
    expect(className).not.toContain("bg-[#1d3149]");
  });
});

/**
 * `OperatingHoursSyncPage.xaml:580`/`:593`/`:617`/`:630` `FontIcon` parity (Phase 61) — the
 * Send-one/Send-all/Compare-one/Compare-all buttons must lead with an icon, matching the WinUI
 * `FontIcon`+`TextBlock` `StackPanel`s, not text-only labels. Segoe Fluent E898/E8F1/E8AB are now
 * the lucide `Upload`/`Send`/`GitCompare` icons (ACC UX renewal P0).
 */
describe("DevicePane — action icons (OperatingHoursSyncPage.xaml:580/:593/:617/:630 FontIcon parity)", () => {
  beforeEach(() => {
    useOperatingHoursStore.getState().reset();
  });

  it("shows the Upload icon on the send-to-current-device button", () => {
    render(<DevicePane />);

    expect(
      screen.getByRole("button", { name: /이 장치에 보내기$/ }).querySelector("svg.lucide-upload"),
    ).toBeInTheDocument();
  });

  it("shows the Send icon on the send-to-all-devices button", () => {
    render(<DevicePane />);

    expect(
      screen.getByRole("button", { name: /전체 전송$/ }).querySelector("svg.lucide-send"),
    ).toBeInTheDocument();
  });

  it("shows the GitCompare icon on both Compare buttons", () => {
    render(<DevicePane />);

    expect(
      screen.getByRole("button", { name: /이 장치와 비교$/ }).querySelector("svg.lucide-git-compare"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /전체 비교$/ }).querySelector("svg.lucide-git-compare"),
    ).toBeInTheDocument();
  });
});

/**
 * The explicit manual send path. The automatic push to every device (at startup and at each top of
 * the hour) was removed, so these two buttons are the only way a schedule reaches a device: they
 * have to stay findable, send what is on screen, and say what happened.
 */
describe("DevicePane — explicit manual schedule send (the only way a schedule reaches a device)", () => {
  /** What the server pane shows: Mon–Fri 09:00–22:00, Sat an edited 10:00–18:00, Sun closed. */
  const SERVER_DAYS: OpsServerDay[] = [
    ...(["MON", "TUE", "WED", "THU", "FRI"] as const).map((dayKey) => ({
      dayKey,
      openMinutes: 540,
      closeMinutes: 1320,
      isClosed: false,
    })),
    { dayKey: "SAT", openMinutes: 600, closeMinutes: 1080, isClosed: false },
    { dayKey: "SUN", openMinutes: 540, closeMinutes: 1320, isClosed: true },
  ];

  /** The same schedule on the wire — a closed day travels as 0/0. */
  const SENT_DAYS = [
    ...["MON", "TUE", "WED", "THU", "FRI"].map((dayOfWeek) => ({
      dayOfWeek,
      openMinutes: 540,
      closeMinutes: 1320,
    })),
    { dayOfWeek: "SAT", openMinutes: 600, closeMinutes: 1080 },
    { dayOfWeek: "SUN", openMinutes: 0, closeMinutes: 0 },
  ];

  /** The read-back after a send finishes, so no store update lands after the test ends. */
  async function readBackSettled() {
    await waitFor(() => expect(deviceGetOperatingHours).toHaveBeenCalledWith(3));
    await waitFor(() => expect(useOperatingHoursStore.getState().deviceReading).toBe(false));
  }

  beforeEach(() => {
    vi.mocked(opsSendToDevice).mockReset();
    vi.mocked(opsSendToDeviceRange).mockReset();
    vi.mocked(opsCompareDeviceRange).mockReset();
    vi.mocked(deviceGetOperatingHours).mockReset();
    // The device does not answer the read-back, which keeps the badge logic out of these tests.
    vi.mocked(deviceGetOperatingHours).mockResolvedValue({
      success: false,
      schedule: null,
      message: "no response",
    });
    useOperatingHoursStore.getState().reset();
    // What the server pane shows after a successful load and one edit (Saturday).
    useOperatingHoursStore.setState({
      loadStatus: "loaded",
      schedule: LOADED_SCHEDULE,
      deviceRangeFrom: 2,
      deviceRangeTo: 4,
      currentDeviceId: 3,
      serverDays: SERVER_DAYS,
    });
  });

  afterEach(async () => {
    await act(async () => {
      await i18n.changeLanguage("ko");
    });
  });

  it("offers both send buttons under the 전송 group, enabled and untouched until pressed", () => {
    render(<DevicePane />);

    const sendGroup = within(screen.getByRole("group", { name: "전송" }));
    expect(sendGroup.getByRole("button", { name: /이 장치에 보내기$/ })).toBeEnabled();
    expect(sendGroup.getByRole("button", { name: /전체 전송$/ })).toBeEnabled();
    expect(opsSendToDevice).not.toHaveBeenCalled();
    expect(opsSendToDeviceRange).not.toHaveBeenCalled();
  });

  it("sends the schedule on screen to the current device and shows the device's answer", async () => {
    vi.mocked(opsSendToDevice).mockResolvedValue({ deviceId: 3, success: true, checksum: 9, message: "OK" });
    render(<DevicePane />);

    fireEvent.click(screen.getByRole("button", { name: /이 장치에 보내기$/ }));

    // Said in the UI language; the device's own word is the hover text.
    expect(await screen.findByText(/^#03에 적용했습니다 · \d{2}:\d{2}$/)).toHaveAttribute("title", "OK");
    expect(screen.queryByText("OK")).not.toBeInTheDocument();
    expect(opsSendToDevice).toHaveBeenCalledTimes(1);
    expect(opsSendToDevice).toHaveBeenCalledWith(3, SENT_DAYS);
    // The device is read back so its badge reflects what it now holds.
    await readBackSettled();
  });

  it("reports a checksum mismatch from the device instead of staying silent", async () => {
    vi.mocked(opsSendToDevice).mockResolvedValue({
      deviceId: 3,
      success: false,
      checksum: 7,
      message: "Checksum mismatch.",
    });
    render(<DevicePane />);

    fireEvent.click(screen.getByRole("button", { name: /이 장치에 보내기$/ }));

    const result = await screen.findByText("#03에 보내지 못했습니다");
    expect(result).toHaveAttribute("title", "Checksum mismatch.");
    expect(result.className).toContain("text-[var(--conn-critical)]");
    await readBackSettled();
  });

  it("shows the error when the send itself fails", async () => {
    vi.mocked(opsSendToDevice).mockRejectedValue(new Error("Serial port is not connected."));
    render(<DevicePane />);

    fireEvent.click(screen.getByRole("button", { name: /이 장치에 보내기$/ }));

    expect(await screen.findByText("#03에 보내지 못했습니다")).toHaveAttribute(
      "title",
      "Serial port is not connected.",
    );
    await readBackSettled();
  });

  it("sends the whole range and reports how many devices took it", async () => {
    vi.mocked(opsSendToDeviceRange).mockResolvedValue([
      { deviceId: 2, success: true, checksum: 9, message: "OK" },
      { deviceId: 3, success: false, checksum: 0, message: "Checksum mismatch." },
      { deviceId: 4, success: true, checksum: 9, message: "OK" },
    ]);
    render(<DevicePane />);

    fireEvent.click(screen.getByRole("button", { name: /전체 전송$/ }));
    expect(opsSendToDeviceRange).not.toHaveBeenCalled();
    confirmSendAll();

    expect(await screen.findByText(/^2\/3대 적용 완료 · \d{2}:\d{2}$/)).toBeInTheDocument();
    expect(opsSendToDeviceRange).toHaveBeenCalledTimes(1);
    expect(opsSendToDeviceRange).toHaveBeenCalledWith(2, 4, SENT_DAYS);
    await readBackSettled();
  });

  it("reports a range send that is rejected as a failure, not as a success tally", async () => {
    vi.mocked(opsSendToDeviceRange).mockRejectedValue(new Error("Not connected to a serial port"));
    render(<DevicePane />);

    fireEvent.click(screen.getByRole("button", { name: /전체 전송$/ }));
    confirmSendAll();

    expect(await screen.findByText("일괄 전송 실패 · Not connected to a serial port")).toBeInTheDocument();
    expect(screen.queryByText(/대 적용 완료/)).not.toBeInTheDocument();
    expect(screen.queryByText(/성공/)).not.toBeInTheDocument();
    await readBackSettled();
  });

  it("says a rejected range send failed in English too", async () => {
    await act(async () => {
      await i18n.changeLanguage("en");
    });
    vi.mocked(opsSendToDeviceRange).mockRejectedValue(new Error("Not connected to a serial port"));
    render(<DevicePane />);

    fireEvent.click(screen.getByRole("button", { name: "Send to all" }));
    confirmSendAll();

    expect(await screen.findByText("Batch send failed · Not connected to a serial port")).toBeInTheDocument();
    expect(screen.queryByText(/Batch complete/)).not.toBeInTheDocument();
    await readBackSettled();
  });

  it("reports a compare-all that is rejected as a failed batch compare, in Korean and English", async () => {
    vi.mocked(opsCompareDeviceRange).mockRejectedValue(new Error("Not connected to a serial port"));
    render(<DevicePane />);

    fireEvent.click(screen.getByRole("button", { name: /전체 비교$/ }));

    expect(await screen.findByText("일괄 비교 실패 · Not connected to a serial port")).toBeInTheDocument();
    expect(screen.queryByText(/대 적용 완료/)).not.toBeInTheDocument();

    await act(async () => {
      await i18n.changeLanguage("en");
    });
    expect(screen.getByText("Batch compare failed · Not connected to a serial port")).toBeInTheDocument();
  });

  it("while a range send is in flight: shows the hint and the progress, locks every button, then frees them", async () => {
    const pending = deferred<OperatingHoursWriteResultDto[]>();
    vi.mocked(opsSendToDeviceRange).mockReturnValueOnce(pending.promise);
    const everyButton = [
      /이 장치에 보내기$/,
      /전체 전송$/,
      /이 장치와 비교$/,
      /전체 비교$/,
      "이전 장치",
      "다음 장치",
    ];
    render(<DevicePane />);
    for (const name of everyButton) {
      expect(screen.getByRole("button", { name })).toBeEnabled();
    }
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /전체 전송$/ }));
    confirmSendAll();

    expect(await screen.findByText("일괄 전송 중...")).toBeInTheDocument();
    // Starts empty; each `ops://batch-progress` event moves it.
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "0");
    act(() => {
      useOperatingHoursStore.getState().applyBatchProgress({ done: 2, total: 3, progress: 66.6 });
    });
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "67");
    for (const name of everyButton) {
      expect(screen.getByRole("button", { name })).toBeDisabled();
    }

    await act(async () => {
      pending.resolve([
        { deviceId: 2, success: true, checksum: 9, message: "OK" },
        { deviceId: 3, success: true, checksum: 9, message: "OK" },
        { deviceId: 4, success: true, checksum: 9, message: "OK" },
      ]);
    });

    // All applied: success tone, and no failed-device list.
    expect(await screen.findByText(/^3\/3대 적용 완료 · \d{2}:\d{2}$/)).toHaveAttribute("data-tone", "success");
    expect(screen.queryByText("실패:")).not.toBeInTheDocument();
    expect(screen.queryByText("일괄 전송 중...")).not.toBeInTheDocument();
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
    await readBackSettled();
    for (const name of everyButton) {
      expect(screen.getByRole("button", { name })).toBeEnabled();
    }
  });

  it("while a compare-all is in flight: says so and locks every button", async () => {
    const pending = deferred<never[]>();
    vi.mocked(opsCompareDeviceRange).mockReturnValueOnce(pending.promise);
    render(<DevicePane />);

    fireEvent.click(screen.getByRole("button", { name: /전체 비교$/ }));

    expect(await screen.findByText("일괄 비교 중...")).toBeInTheDocument();
    expect(screen.getByRole("progressbar")).toBeInTheDocument();
    for (const name of [/이 장치에 보내기$/, /전체 전송$/, /이 장치와 비교$/, /전체 비교$/]) {
      expect(screen.getByRole("button", { name })).toBeDisabled();
    }

    await act(async () => {
      pending.resolve([]);
    });
    await waitFor(() => expect(screen.queryByText("일괄 비교 중...")).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: /전체 전송$/ })).toBeEnabled();
  });

  it("while a single send is in flight: no progress bar, every button locked, then freed", async () => {
    const pending = deferred<OperatingHoursWriteResultDto>();
    vi.mocked(opsSendToDevice).mockReturnValueOnce(pending.promise);
    render(<DevicePane />);

    fireEvent.click(screen.getByRole("button", { name: /이 장치에 보내기$/ }));

    await waitFor(() => expect(screen.getByRole("button", { name: /이 장치에 보내기$/ })).toBeDisabled());
    expect(screen.getByRole("button", { name: /전체 전송$/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: /이 장치와 비교$/ })).toBeDisabled();
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();

    await act(async () => {
      pending.resolve({ deviceId: 3, success: true, checksum: 9, message: "OK" });
    });

    expect(await screen.findByText(/^#03에 적용했습니다 · \d{2}:\d{2}$/)).toBeInTheDocument();
    await readBackSettled();
    expect(screen.getByRole("button", { name: /이 장치에 보내기$/ })).toBeEnabled();
  });
});

/**
 * "스케줄 서버 로드가 실패하면 기본값 전송하지마" — the send buttons only work on a schedule a load
 * succeeded with. Until then (never loaded, loading, or the load failed) they are off, the note
 * beside them says why, and "서버에서 불러오기" is the way out.
 */
describe("DevicePane — send buttons wait for a loaded server schedule", () => {
  const SEND_ONE = /이 장치에 보내기$/;
  const SEND_ALL = /전체 전송$/;
  const LOAD_AGAIN = /서버에서 불러오기$/;
  const NOT_LOADED_NOTE = "서버에서 운영시간을 불러온 뒤에 장치로 보낼 수 있습니다.";
  const LOAD_FAILED_NOTE = /서버 운영시간을 확인하지 못해 장치로 보내지 않습니다/;

  const LOADED: OperatingHoursLoadResultDto = {
    success: true,
    fromCache: false,
    message: "Loaded operating hours from server.",
    code: null,
    schedule: LOADED_SCHEDULE,
  };

  beforeEach(() => {
    vi.mocked(opsLoadFromServer).mockReset();
    vi.mocked(opsSendToDevice).mockReset();
    vi.mocked(opsSendToDeviceRange).mockReset();
    vi.mocked(deviceGetOperatingHours).mockReset();
    useOperatingHoursStore.getState().reset();
  });

  afterEach(async () => {
    await act(async () => {
      await i18n.changeLanguage("ko");
    });
  });

  it("never loaded: both send buttons are off, and the note says the schedule is not loaded yet", () => {
    render(<DevicePane />);

    expect(screen.getByRole("button", { name: SEND_ONE })).toBeDisabled();
    expect(screen.getByRole("button", { name: SEND_ALL })).toBeDisabled();
    expect(screen.getByText(NOT_LOADED_NOTE)).toBeInTheDocument();
    expect(screen.queryByText(LOAD_FAILED_NOTE)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: LOAD_AGAIN })).toBeEnabled();
  });

  it("while loading: the same note, and the load button waits for the load in flight", () => {
    useOperatingHoursStore.setState({ loadStatus: "loading" });

    render(<DevicePane />);

    expect(screen.getByRole("button", { name: SEND_ONE })).toBeDisabled();
    expect(screen.getByRole("button", { name: SEND_ALL })).toBeDisabled();
    expect(screen.getByText(NOT_LOADED_NOTE)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: LOAD_AGAIN })).toBeDisabled();
  });

  it("after a failed load: both send buttons are off and the note says nothing is sent", () => {
    useOperatingHoursStore.setState({ loadStatus: "error", serverStatusMessage: "Backend is unreachable." });

    render(<DevicePane />);

    expect(screen.getByRole("button", { name: SEND_ONE })).toBeDisabled();
    expect(screen.getByRole("button", { name: SEND_ALL })).toBeDisabled();
    const note = screen.getByText(LOAD_FAILED_NOTE);
    // It names the thing the operator is worried about: what is on screen may be a default.
    expect(note).toHaveTextContent("기본값");
    expect(screen.queryByText(NOT_LOADED_NOTE)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: LOAD_AGAIN })).toBeEnabled();
  });

  it("ties the note to both send buttons for assistive technology", () => {
    useOperatingHoursStore.setState({ loadStatus: "error" });

    render(<DevicePane />);

    const note = screen.getByText(LOAD_FAILED_NOTE);
    expect(note.id).not.toBe("");
    expect(screen.getByRole("button", { name: SEND_ONE })).toHaveAttribute("aria-describedby", note.id);
    expect(screen.getByRole("button", { name: SEND_ALL })).toHaveAttribute("aria-describedby", note.id);
  });

  it("clicking a disabled send button sends nothing", () => {
    useOperatingHoursStore.setState({ loadStatus: "error" });
    render(<DevicePane />);

    fireEvent.click(screen.getByRole("button", { name: SEND_ONE }));
    fireEvent.click(screen.getByRole("button", { name: SEND_ALL }));

    expect(opsSendToDevice).not.toHaveBeenCalled();
    expect(opsSendToDeviceRange).not.toHaveBeenCalled();
    expect(deviceGetOperatingHours).not.toHaveBeenCalled();
  });

  it("leaves the compare buttons alone — they only read from devices", () => {
    useOperatingHoursStore.setState({ loadStatus: "error" });

    render(<DevicePane />);

    expect(screen.getByRole("button", { name: /이 장치와 비교$/ })).toBeEnabled();
    expect(screen.getByRole("button", { name: /전체 비교$/ })).toBeEnabled();
  });

  it("the retry runs the server load, and a successful load turns the buttons on and the note off", async () => {
    vi.mocked(opsLoadFromServer).mockResolvedValue(LOADED);
    useOperatingHoursStore.setState({ loadStatus: "error" });
    render(<DevicePane />);

    fireEvent.click(screen.getByRole("button", { name: LOAD_AGAIN }));

    await waitFor(() => expect(screen.getByRole("button", { name: SEND_ONE })).toBeEnabled());
    expect(opsLoadFromServer).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: SEND_ALL })).toBeEnabled();
    expect(screen.queryByText(LOAD_FAILED_NOTE)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: LOAD_AGAIN })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: SEND_ONE })).not.toHaveAttribute("aria-describedby");
  });

  it("the retry keeps the buttons off when the load fails again", async () => {
    vi.mocked(opsLoadFromServer).mockResolvedValue({
      success: false,
      fromCache: false,
      message: "Backend is unreachable.",
      code: null,
      schedule: null,
    });
    useOperatingHoursStore.setState({ loadStatus: "error" });
    render(<DevicePane />);

    fireEvent.click(screen.getByRole("button", { name: LOAD_AGAIN }));

    await waitFor(() => expect(opsLoadFromServer).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByRole("button", { name: LOAD_AGAIN })).toBeEnabled());
    expect(screen.getByRole("button", { name: SEND_ONE })).toBeDisabled();
    expect(screen.getByRole("button", { name: SEND_ALL })).toBeDisabled();
    expect(screen.getByText(LOAD_FAILED_NOTE)).toBeInTheDocument();
  });

  it("loaded from the server: both send buttons are on and there is no note or retry", () => {
    useOperatingHoursStore.setState({ loadStatus: "loaded", isFromCache: false, schedule: LOADED_SCHEDULE });

    render(<DevicePane />);

    expect(screen.getByRole("button", { name: SEND_ONE })).toBeEnabled();
    expect(screen.getByRole("button", { name: SEND_ALL })).toBeEnabled();
    expect(screen.queryByText(NOT_LOADED_NOTE)).not.toBeInTheDocument();
    expect(screen.queryByText(LOAD_FAILED_NOTE)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: LOAD_AGAIN })).not.toBeInTheDocument();
  });

  it("loaded from the cache: the backend reported it a success with a schedule, so the buttons are on", () => {
    useOperatingHoursStore.setState({ loadStatus: "loaded", isFromCache: true, schedule: LOADED_SCHEDULE });

    render(<DevicePane />);

    expect(screen.getByRole("button", { name: SEND_ONE })).toBeEnabled();
    expect(screen.getByRole("button", { name: SEND_ALL })).toBeEnabled();
    expect(screen.queryByText(LOAD_FAILED_NOTE)).not.toBeInTheDocument();
  });

  it("says it in English too, with the same load button label as the server pane", async () => {
    await act(async () => {
      await i18n.changeLanguage("en");
    });
    useOperatingHoursStore.setState({ loadStatus: "error" });

    render(<DevicePane />);

    const note = screen.getByText(/could not be confirmed, so nothing is sent to devices/);
    expect(note).toHaveTextContent("defaults");
    expect(screen.getByRole("button", { name: "Send to this device" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Send to all" })).toBeDisabled();
    expect(within(note.parentElement!).getByRole("button", { name: "Load from server" })).toBeEnabled();
  });
});

/**
 * A row that is not closed but opens and closes at the same minute would go out as a closed day —
 * 00:00–00:00 is how the wire says "closed" — so the send buttons stay off while one is on screen.
 * The note under them says why, and has no "load again" button: a load is not what is missing.
 */
describe("DevicePane — send buttons wait for rows that mean what they show", () => {
  const SEND_ONE = /이 장치에 보내기$/;
  const SEND_ALL = /전체 전송$/;
  const LOAD_AGAIN = /서버에서 불러오기$/;
  const EQUAL_TIMES_NOTE =
    "서버 마스터 스케줄에 여는 시간과 닫는 시간이 같은 요일이 있어 장치로 보내지 않습니다. 해당 요일의 시간을 고치거나 휴무로 지정하십시오.";
  const NOT_LOADED_NOTE = "서버에서 운영시간을 불러온 뒤에 장치로 보낼 수 있습니다.";
  const LOAD_FAILED_NOTE = /서버 운영시간을 확인하지 못해 장치로 보내지 않습니다/;

  /** Mon–Sun 09:00–22:00, with Monday replaced. */
  const week = (monday: Partial<OpsServerDay>): OpsServerDay[] =>
    OPS_DAY_META.map(({ key }) => ({
      dayKey: key,
      openMinutes: 540,
      closeMinutes: 1320,
      isClosed: false,
      ...(key === "MON" ? monday : {}),
    }));

  /** A load that succeeded, with Monday 00:00–00:00 on screen and the open switch off. */
  function loadedWithEqualMonday() {
    useOperatingHoursStore.setState({
      loadStatus: "loaded",
      schedule: LOADED_SCHEDULE,
      serverDays: week({ openMinutes: 0, closeMinutes: 0 }),
    });
  }

  beforeEach(() => {
    vi.mocked(opsLoadFromServer).mockReset();
    vi.mocked(opsSendToDevice).mockReset();
    vi.mocked(opsSendToDeviceRange).mockReset();
    vi.mocked(deviceGetOperatingHours).mockReset();
    vi.mocked(deviceGetOperatingHours).mockResolvedValue({ success: false, schedule: null, message: "no response" });
    useOperatingHoursStore.getState().reset();
  });

  afterEach(async () => {
    await act(async () => {
      await i18n.changeLanguage("ko");
    });
  });

  it("loaded, but a day opens and closes at the same minute: both send buttons are off and the note says so, with no load button", () => {
    loadedWithEqualMonday();

    render(<DevicePane />);

    expect(screen.getByRole("button", { name: SEND_ONE })).toBeDisabled();
    expect(screen.getByRole("button", { name: SEND_ALL })).toBeDisabled();
    expect(screen.getByText(EQUAL_TIMES_NOTE)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: LOAD_AGAIN })).not.toBeInTheDocument();
    expect(screen.queryByText(NOT_LOADED_NOTE)).not.toBeInTheDocument();
    expect(screen.queryByText(LOAD_FAILED_NOTE)).not.toBeInTheDocument();
  });

  it("names an equal pair that is not midnight the same way", () => {
    loadedWithEqualMonday();
    useOperatingHoursStore.setState({ serverDays: week({ openMinutes: 540, closeMinutes: 540 }) });

    render(<DevicePane />);

    expect(screen.getByRole("button", { name: SEND_ONE })).toBeDisabled();
    expect(screen.getByText(EQUAL_TIMES_NOTE)).toBeInTheDocument();
  });

  it("ties the note to both send buttons for assistive technology", () => {
    loadedWithEqualMonday();

    render(<DevicePane />);

    const note = screen.getByText(EQUAL_TIMES_NOTE);
    expect(note.id).not.toBe("");
    expect(screen.getByRole("button", { name: SEND_ONE })).toHaveAttribute("aria-describedby", note.id);
    expect(screen.getByRole("button", { name: SEND_ALL })).toHaveAttribute("aria-describedby", note.id);
  });

  it("clicking a disabled send button sends nothing, and nothing is read back either", () => {
    loadedWithEqualMonday();
    render(<DevicePane />);

    fireEvent.click(screen.getByRole("button", { name: SEND_ONE }));
    fireEvent.click(screen.getByRole("button", { name: SEND_ALL }));

    expect(opsSendToDevice).not.toHaveBeenCalled();
    expect(opsSendToDeviceRange).not.toHaveBeenCalled();
    expect(deviceGetOperatingHours).not.toHaveBeenCalled();
  });

  it("leaves the compare buttons and the re-read alone — they only read from devices", () => {
    loadedWithEqualMonday();

    render(<DevicePane />);

    expect(screen.getByRole("button", { name: /이 장치와 비교$/ })).toBeEnabled();
    expect(screen.getByRole("button", { name: /전체 비교$/ })).toBeEnabled();
    expect(screen.getByRole("button", { name: /장치 값 다시 읽기$/ })).toBeEnabled();
  });

  it.each([
    ["a time of the day is changed", { openMinutes: 0, closeMinutes: 600 }],
    ["the day is marked closed", { isClosed: true }],
    ["the day is marked closed over 00:00–00:00", { openMinutes: 0, closeMinutes: 0, isClosed: true }],
  ] as const)("turns the buttons on and the note off when %s", (_what, fix) => {
    loadedWithEqualMonday();
    render(<DevicePane />);
    expect(screen.getByRole("button", { name: SEND_ONE })).toBeDisabled();

    act(() => {
      useOperatingHoursStore.getState().setServerDay("MON", fix);
    });

    expect(screen.getByRole("button", { name: SEND_ONE })).toBeEnabled();
    expect(screen.getByRole("button", { name: SEND_ALL })).toBeEnabled();
    expect(screen.queryByText(EQUAL_TIMES_NOTE)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: SEND_ONE })).not.toHaveAttribute("aria-describedby");
  });

  it("names the load first when it is missing too — loading again is what fixes the rows on screen", () => {
    loadedWithEqualMonday();
    useOperatingHoursStore.setState({ loadStatus: "error" });

    render(<DevicePane />);

    expect(screen.getByText(LOAD_FAILED_NOTE)).toBeInTheDocument();
    expect(screen.queryByText(EQUAL_TIMES_NOTE)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: LOAD_AGAIN })).toBeEnabled();
  });

  it.each([
    ["closes before it opens (overnight)", { openMinutes: 1320, closeMinutes: 120 }],
    ["closes at 24:00", { openMinutes: 540, closeMinutes: 1440 }],
  ] as const)("loaded, but a day %s: both send buttons are off and the note says so, with no load button", (_what, monday) => {
    useOperatingHoursStore.setState({ loadStatus: "loaded", schedule: LOADED_SCHEDULE, serverDays: week(monday) });

    render(<DevicePane />);

    const note = screen.getByText(/서버 마스터 스케줄에 시간이 잘못된 요일\(자정을 넘기거나 00:00~23:59 밖\)이 있어/);
    expect(screen.getByRole("button", { name: SEND_ONE })).toBeDisabled();
    expect(screen.getByRole("button", { name: SEND_ALL })).toHaveAttribute("aria-describedby", note.id);
    expect(screen.getByRole("button", { name: SEND_ALL })).toBeDisabled();
    expect(screen.queryByRole("button", { name: LOAD_AGAIN })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: SEND_ONE }));
    expect(opsSendToDevice).not.toHaveBeenCalled();
  });

  it("does not hold the sends off for a closed day", () => {
    useOperatingHoursStore.setState({
      loadStatus: "loaded",
      schedule: LOADED_SCHEDULE,
      serverDays: week({ openMinutes: 1320, closeMinutes: 120, isClosed: true }),
    });

    render(<DevicePane />);

    expect(screen.getByRole("button", { name: SEND_ONE })).toBeEnabled();
    expect(screen.getByRole("button", { name: SEND_ALL })).toBeEnabled();
  });

  it("says it in English too", async () => {
    await act(async () => {
      await i18n.changeLanguage("en");
    });
    loadedWithEqualMonday();

    render(<DevicePane />);

    expect(
      screen.getByText(
        "Some days in the server master schedule have the same open and close time, so nothing is sent to devices. Change the times of those days or mark them closed.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send to this device" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Send to all" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Load from server" })).not.toBeInTheDocument();
  });
});

/**
 * "장치 값 다시 읽기" — an on-demand GET_OPERATE_TIME of the selected device. It reads and nothing
 * else: no send command is reachable from it, even while the send buttons are on.
 */
describe("DevicePane — re-reading the device's stored schedule", () => {
  const REREAD = /장치 값 다시 읽기$/;
  const LAST_READ = /마지막 읽기/;

  /** A device open 09:00–22:00 all week — the store's initial server rows, so it reads as a match. */
  const STORED: OperatingHoursDeviceReadDto = {
    success: true,
    message: "OK",
    schedule: {
      timezoneOffsetMinutes: 540,
      checksum: 1,
      days: ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"].map((dayOfWeek) => ({
        dayOfWeek,
        openMinutes: 540,
        closeMinutes: 1320,
      })),
    },
  };
  const NO_RESPONSE: OperatingHoursDeviceReadDto = {
    success: false,
    schedule: null,
    message: "No response from device.",
  };
  const DEVICE_ERROR: OperatingHoursDeviceReadDto = {
    success: false,
    schedule: null,
    message: "Device did not recognize the command.",
  };
  const NOT_STORED: OperatingHoursDeviceReadDto = {
    success: true,
    message: "OK",
    schedule: { timezoneOffsetMinutes: 540, checksum: 0, days: [] },
  };

  const rereadButton = () => screen.getByRole("button", { name: REREAD });
  const spinner = () => rereadButton().querySelector("svg.lucide-refresh-cw");
  const pendingSpinner = () => rereadButton().querySelector("[data-pending-spinner]");
  const badge = (container: HTMLElement) => container.querySelector(".rounded-full");

  beforeEach(() => {
    vi.mocked(deviceGetOperatingHours).mockReset();
    vi.mocked(opsSendToDevice).mockReset();
    vi.mocked(opsSendToDeviceRange).mockReset();
    useOperatingHoursStore.getState().reset();
    // A loaded schedule, so the send buttons are on: re-reading has to stay clear of them anyway.
    useOperatingHoursStore.setState({
      loadStatus: "loaded",
      schedule: LOADED_SCHEDULE,
      deviceRangeFrom: 2,
      deviceRangeTo: 4,
      currentDeviceId: 3,
    });
  });

  afterEach(async () => {
    vi.useRealTimers();
    await act(async () => {
      await i18n.changeLanguage("ko");
    });
  });

  it("offers a Re-read button with the refresh icon, on and quiet until it is pressed", () => {
    render(<DevicePane />);

    expect(rereadButton()).toBeEnabled();
    expect(rereadButton()).toHaveAttribute("aria-busy", "false");
    expect(spinner()).toBeInTheDocument();
    expect(spinner()).not.toHaveClass("animate-spin");
    // Opening the pane reads nothing, and there is no time to show yet.
    expect(deviceGetOperatingHours).not.toHaveBeenCalled();
    expect(screen.queryByText(LAST_READ)).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("reads the selected device once, by its ID, and sends nothing — with the send buttons on", async () => {
    vi.mocked(deviceGetOperatingHours).mockResolvedValue(STORED);
    render(<DevicePane />);
    expect(screen.getByRole("button", { name: /이 장치에 보내기$/ })).toBeEnabled();
    expect(screen.getByRole("button", { name: /전체 전송$/ })).toBeEnabled();

    fireEvent.click(rereadButton());

    expect(await screen.findByText(LAST_READ)).toBeInTheDocument();
    expect(deviceGetOperatingHours).toHaveBeenCalledTimes(1);
    expect(deviceGetOperatingHours).toHaveBeenCalledWith(3);
    expect(opsSendToDevice).not.toHaveBeenCalled();
    expect(opsSendToDeviceRange).not.toHaveBeenCalled();
    // What the device returned is on screen.
    expect(screen.getAllByText("09:00")).toHaveLength(7);
    expect(screen.getByText("일치")).toBeInTheDocument();
  });

  it("is not tied to the send gate: it reads even though the server schedule failed to load", async () => {
    useOperatingHoursStore.setState({ loadStatus: "error", schedule: null });
    vi.mocked(deviceGetOperatingHours).mockResolvedValue(STORED);
    render(<DevicePane />);
    expect(screen.getByRole("button", { name: /이 장치에 보내기$/ })).toBeDisabled();

    expect(rereadButton()).toBeEnabled();
    fireEvent.click(rereadButton());

    expect(await screen.findByText(LAST_READ)).toBeInTheDocument();
    expect(deviceGetOperatingHours).toHaveBeenCalledTimes(1);
    // The read did not unlock the send buttons.
    expect(screen.getByRole("button", { name: /이 장치에 보내기$/ })).toBeDisabled();
    expect(opsSendToDevice).not.toHaveBeenCalled();
  });

  it("while the read is under way: disabled, busy and spinning, and a second press starts nothing", async () => {
    const pending = deferred<OperatingHoursDeviceReadDto>();
    vi.mocked(deviceGetOperatingHours).mockReturnValueOnce(pending.promise);
    render(<DevicePane />);

    fireEvent.click(rereadButton());

    await waitFor(() => expect(rereadButton()).toBeDisabled());
    expect(rereadButton()).toHaveAttribute("aria-busy", "true");
    expect(pendingSpinner()).not.toBeNull();
    fireEvent.click(rereadButton());
    expect(deviceGetOperatingHours).toHaveBeenCalledTimes(1);

    await act(async () => {
      pending.resolve(STORED);
    });

    await waitFor(() => expect(rereadButton()).toBeEnabled());
    expect(rereadButton()).toHaveAttribute("aria-busy", "false");
    expect(spinner()).not.toHaveClass("animate-spin");
  });

  it.each([
    ["a single send", { deviceSending: true }],
    ["a batch", { isBatchInProgress: true }],
    ["a compare", { compareBusy: true }],
  ] as const)(
    "while %s is running: disabled and busy too, and it frees up afterwards",
    (_name, busyState) => {
      render(<DevicePane />);

      act(() => {
        useOperatingHoursStore.setState(busyState);
      });

      expect(rereadButton()).toBeDisabled();
      expect(rereadButton()).toHaveAttribute("aria-busy", "true");
      // Only the button whose action runs spins (t19-c15b); this one is just blocked.
      expect(pendingSpinner()).toBeNull();
      fireEvent.click(rereadButton());
      expect(deviceGetOperatingHours).not.toHaveBeenCalled();

      act(() => {
        useOperatingHoursStore.setState({
          deviceSending: false,
          isBatchInProgress: false,
          compareBusy: false,
        });
      });

      expect(rereadButton()).toBeEnabled();
      expect(rereadButton()).toHaveAttribute("aria-busy", "false");
    },
  );

  describe("when the read leaves the rows empty it says why — and the three reasons differ", () => {
    const NO_RESPONSE_TEXT = "장치가 응답하지 않습니다. 연결 상태와 장치 ID를 확인하십시오.";

    it.each([
      {
        reason: "no response (timeout)",
        answer: NO_RESPONSE,
        text: NO_RESPONSE_TEXT,
        badgeText: "응답 없음",
        role: "alert",
      },
      {
        reason: "no response (not connected: the call itself is rejected)",
        answer: new Error("Not connected to a serial port"),
        text: NO_RESPONSE_TEXT,
        title: `${NO_RESPONSE_TEXT} · Not connected to a serial port`,
        badgeText: "응답 없음",
        role: "alert",
      },
      {
        reason: "an error from the device",
        answer: DEVICE_ERROR,
        text: "장치가 읽기 요청에 오류를 돌려주었습니다.",
        title: "장치가 읽기 요청에 오류를 돌려주었습니다. · Device did not recognize the command.",
        badgeText: "장치 오류",
        role: "alert",
      },
      {
        reason: "nothing stored yet",
        answer: NOT_STORED,
        text: "이 장치에는 아직 저장된 운영시간이 없습니다.",
        badgeText: "저장된 값 없음",
        role: "status",
      },
    ])("$reason", async ({ answer, text, title, badgeText, role }) => {
      if (answer instanceof Error) {
        vi.mocked(deviceGetOperatingHours).mockRejectedValue(answer);
      } else {
        vi.mocked(deviceGetOperatingHours).mockResolvedValue(answer);
      }
      const { container } = render(<DevicePane />);

      fireEvent.click(rereadButton());

      const line = await screen.findByRole(role);
      expect(line).toHaveTextContent(text);
      expect(line.textContent).toBe(text);
      // The backend's own (English) words stay out of the Korean sentence, in its hover text only.
      if (title) {
        expect(line).toHaveAttribute("title", title);
      } else {
        expect(line).not.toHaveAttribute("title");
      }
      expect(badge(container)).toHaveTextContent(badgeText);
      expect((badge(container) as HTMLElement).style.backgroundColor).toBe("var(--ops-error)");
      // No day came back: every row is blank, whichever way the read failed.
      expect(screen.getAllByText("--:--")).toHaveLength(14);
      expect(screen.getByText(LAST_READ)).toBeInTheDocument();
    });

    it("never calls nothing-stored 'no response', and never calls an answer 'no response'", async () => {
      vi.mocked(deviceGetOperatingHours)
        .mockResolvedValueOnce(NOT_STORED)
        .mockResolvedValueOnce(DEVICE_ERROR);
      render(<DevicePane />);

      fireEvent.click(rereadButton());
      await screen.findByText("이 장치에는 아직 저장된 운영시간이 없습니다.");
      expect(screen.queryByText("응답 없음")).not.toBeInTheDocument();
      expect(screen.queryByText(/응답하지 않습니다/)).not.toBeInTheDocument();

      fireEvent.click(rereadButton());
      await screen.findByText(/오류를 돌려주었습니다/);
      expect(screen.queryByText("응답 없음")).not.toBeInTheDocument();
      expect(screen.queryByText(/응답하지 않습니다/)).not.toBeInTheDocument();
    });

    it("says each reason in English too", async () => {
      await act(async () => {
        await i18n.changeLanguage("en");
      });
      vi.mocked(deviceGetOperatingHours)
        .mockResolvedValueOnce(NO_RESPONSE)
        .mockResolvedValueOnce(DEVICE_ERROR)
        .mockResolvedValueOnce(NOT_STORED);
      const { container } = render(<DevicePane />);

      fireEvent.click(screen.getByRole("button", { name: "Re-read device" }));
      expect(
        await screen.findByText(
          "The device did not respond. Check the connection and the device ID.",
        ),
      ).toBeInTheDocument();
      expect(badge(container)).toHaveTextContent("No response");

      fireEvent.click(screen.getByRole("button", { name: "Re-read device" }));
      expect(
        await screen.findByText("The device answered the read request with an error."),
      ).toHaveAttribute(
        "title",
        "The device answered the read request with an error. · Device did not recognize the command.",
      );
      expect(badge(container)).toHaveTextContent("Device error");

      fireEvent.click(screen.getByRole("button", { name: "Re-read device" }));
      expect(
        await screen.findByText("This device has no operating hours stored yet."),
      ).toBeInTheDocument();
      expect(badge(container)).toHaveTextContent("Nothing stored");
    });

    it("replaces the error with the schedule once a later read finds one", async () => {
      vi.mocked(deviceGetOperatingHours)
        .mockResolvedValueOnce(NO_RESPONSE)
        .mockResolvedValueOnce(STORED);
      const { container } = render(<DevicePane />);

      fireEvent.click(rereadButton());
      expect(await screen.findByRole("alert")).toBeInTheDocument();

      fireEvent.click(rereadButton());

      await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
      expect(screen.getAllByText("09:00")).toHaveLength(7);
      expect(badge(container)).toHaveTextContent("일치");
    });
  });

  describe("the time of the last read", () => {
    it("shows when the last read finished, in local time — for a read that failed as well", async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date(2026, 10, 9, 14, 3, 7));
      vi.mocked(deviceGetOperatingHours)
        .mockResolvedValueOnce(STORED)
        .mockResolvedValueOnce(NO_RESPONSE);
      render(<DevicePane />);
      expect(screen.queryByText(LAST_READ)).not.toBeInTheDocument();

      fireEvent.click(rereadButton());
      expect(await screen.findByText("마지막 읽기 14:03:07")).toBeInTheDocument();

      vi.setSystemTime(new Date(2026, 10, 9, 14, 5, 9));
      fireEvent.click(rereadButton());
      expect(await screen.findByText("마지막 읽기 14:05:09")).toBeInTheDocument();
      expect(screen.queryByText("마지막 읽기 14:03:07")).not.toBeInTheDocument();
    });

    it("says it in English too", async () => {
      await act(async () => {
        await i18n.changeLanguage("en");
      });
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date(2026, 10, 9, 9, 8, 7));
      vi.mocked(deviceGetOperatingHours).mockResolvedValue(STORED);
      render(<DevicePane />);

      fireEvent.click(screen.getByRole("button", { name: "Re-read device" }));

      expect(await screen.findByText("Last read 09:08:07")).toBeInTheDocument();
    });

    it("is forgotten, with the rows and the badge, when another device is selected — before its read lands", async () => {
      vi.mocked(deviceGetOperatingHours).mockResolvedValueOnce(STORED);
      render(<DevicePane />);
      fireEvent.click(rereadButton());
      expect(await screen.findByText(LAST_READ)).toBeInTheDocument();
      expect(screen.getAllByText("09:00")).toHaveLength(7);
      const pending = deferred<OperatingHoursDeviceReadDto>();
      vi.mocked(deviceGetOperatingHours).mockReturnValueOnce(pending.promise);

      fireEvent.click(screen.getByRole("button", { name: "다음 장치" }));

      expect(deviceGetOperatingHours).toHaveBeenLastCalledWith(4);
      expect(screen.getByLabelText("읽을 장치 ID")).toHaveValue("4");
      expect(screen.queryByText(LAST_READ)).not.toBeInTheDocument();
      expect(screen.queryByText("09:00")).not.toBeInTheDocument();
      expect(screen.getByText("읽기 전")).toBeInTheDocument();

      await act(async () => {
        pending.resolve(NO_RESPONSE);
      });

      expect(await screen.findByText(LAST_READ)).toBeInTheDocument();
      expect(screen.getByRole("alert")).toBeInTheDocument();
    });
  });

  it("ignores an answer that comes back after the range moved the selection to another device", async () => {
    const pending = deferred<OperatingHoursDeviceReadDto>();
    vi.mocked(deviceGetOperatingHours).mockReturnValueOnce(pending.promise);
    render(<DevicePane />);
    fireEvent.click(rereadButton());
    await waitFor(() => expect(rereadButton()).toBeDisabled());

    // Range 4–4: device #03 is outside it, so the selection moves to #04 and nothing reads it.
    fireEvent.change(screen.getAllByRole("spinbutton")[0], { target: { value: "4" } });

    expect(screen.getByLabelText("읽을 장치 ID")).toHaveValue("4");
    // The pane is not left waiting for a device that is no longer selected.
    expect(rereadButton()).toBeEnabled();

    await act(async () => {
      pending.resolve(STORED);
    });

    // Device #03's schedule does not show up under #04.
    expect(screen.queryByText("09:00")).not.toBeInTheDocument();
    expect(screen.queryByText(LAST_READ)).not.toBeInTheDocument();
    expect(screen.getByText("읽기 전")).toBeInTheDocument();
    expect(rereadButton()).toBeEnabled();
  });

  it.each(["ko", "en"] as const)(
    "is described in the operating-hours manual with the labels the pane shows (%s)",
    (lang) => {
      const strings = lang === "ko" ? koJson : enJson;
      const { body } = getTopic(lang, "operating-hours")!;

      const labels = [
        strings.OperatingHours_Device_Reread,
        strings.OperatingHours_Device_Status_DeviceError,
        strings.OperatingHours_Device_Status_NotStored,
        strings.OperatingHours_Device_ReadError_NoResponse,
        strings.OperatingHours_Device_ReadError_DeviceError,
        strings.OperatingHours_Device_ReadError_NotStored,
        // The stamp carries the time as a placeholder; the manual shows an example time after it.
        strings.OperatingHours_Device_LastRead.replace(" {{time}}", ""),
      ];
      expect(labels.filter((label) => !body.includes(label))).toEqual([]);
    },
  );
});

/**
 * The device to read is picked from a native select of the ID range this pane shows — the range
 * "Send to all" and "Compare all" walk — and ‹ › step through the same list. Picking an ID is a
 * read (GET_OPERATE_TIME) and nothing else, whatever state the send buttons are in. The select
 * goes through the shared `<Select>`, so `test/native-controls.test.ts` and
 * `test/theme-contrast.test.ts` already hold its popup colors in both themes.
 */
describe("DevicePane — device ID select", () => {
  /** A device open 09:00–22:00 all week — the store's initial server rows, so it reads as a match. */
  const STORED: OperatingHoursDeviceReadDto = {
    success: true,
    message: "OK",
    schedule: {
      timezoneOffsetMinutes: 540,
      checksum: 1,
      days: ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"].map((dayOfWeek) => ({
        dayOfWeek,
        openMinutes: 540,
        closeMinutes: 1320,
      })),
    },
  };
  /** Every IPC that is not the read — none of them may be reached from the select. */
  const NOT_THE_READ = [opsSendToDevice, opsSendToDeviceRange, opsCompareDevice, opsCompareDeviceRange];

  const idSelect = (name = "읽을 장치 ID") => screen.getByRole("combobox", { name });
  const options = () => within(idSelect()).getAllByRole("option") as HTMLOptionElement[];
  const optionLabels = () => options().map((option) => option.textContent);
  const rangeInput = (end: "from" | "to") => screen.getAllByRole("spinbutton")[end === "from" ? 0 : 1];
  /** Lets the read a selection starts finish, so no store update lands after the test. */
  const readSettled = () =>
    waitFor(() => expect(useOperatingHoursStore.getState().deviceReading).toBe(false));

  beforeEach(() => {
    vi.mocked(deviceGetOperatingHours).mockReset();
    vi.mocked(deviceGetOperatingHours).mockResolvedValue(STORED);
    for (const ipc of NOT_THE_READ) {
      vi.mocked(ipc).mockReset();
    }
    useOperatingHoursStore.getState().reset();
    // A loaded schedule, so the send buttons are on: picking an ID has to stay clear of them anyway.
    useOperatingHoursStore.setState({
      loadStatus: "loaded",
      schedule: LOADED_SCHEDULE,
      deviceRangeFrom: 2,
      deviceRangeTo: 4,
      currentDeviceId: 3,
    });
  });

  afterEach(async () => {
    await act(async () => {
      await i18n.changeLanguage("ko");
    });
  });

  it("is a labelled native select listing every ID of the range as #NNN, the current device selected", () => {
    render(<DevicePane />);

    expect(idSelect().tagName).toBe("SELECT");
    expect(optionLabels()).toEqual(["#02", "#03", "#04"]);
    expect(options().map((option) => option.value)).toEqual(["2", "3", "4"]);
    expect(idSelect()).toHaveValue("3");
    expect(idSelect()).toBeEnabled();
    // Opening the pane reads nothing.
    expect(deviceGetOperatingHours).not.toHaveBeenCalled();
  });

  it("pads every ID to three digits and lists all 254 a device can have", () => {
    useOperatingHoursStore.setState({ deviceRangeFrom: 1, deviceRangeTo: 254, currentDeviceId: 1 });

    render(<DevicePane />);

    const labels = optionLabels();
    expect(labels).toHaveLength(254);
    expect(labels.slice(0, 3)).toEqual(["#01", "#02", "#03"]);
    expect(labels[99]).toBe("#100");
    expect(labels[253]).toBe("#254");
    expect(idSelect()).toHaveValue("1");
  });

  it("keeps the status badge beside the select", () => {
    const { container } = render(<DevicePane />);

    expect(container.querySelector(".rounded-full")).toHaveTextContent("읽기 전");
    expect(idSelect().parentElement).toContainElement(container.querySelector(".rounded-full") as HTMLElement);
  });

  it("follows the selected device wherever it moves: ‹ ›, the store, a range that clamps it", async () => {
    render(<DevicePane />);

    fireEvent.click(screen.getByRole("button", { name: "이전 장치" }));
    expect(idSelect()).toHaveValue("2");
    await readSettled();

    act(() => {
      useOperatingHoursStore.setState({ currentDeviceId: 4 });
    });
    expect(idSelect()).toHaveValue("4");

    fireEvent.change(rangeInput("to"), { target: { value: "3" } });
    expect(useOperatingHoursStore.getState().currentDeviceId).toBe(3);
    expect(idSelect()).toHaveValue("3");
  });

  it("reads the picked device by its ID and sends nothing — with the send buttons on", async () => {
    render(<DevicePane />);
    expect(screen.getByRole("button", { name: /이 장치에 보내기$/ })).toBeEnabled();
    expect(screen.getByRole("button", { name: /전체 전송$/ })).toBeEnabled();

    fireEvent.change(idSelect(), { target: { value: "4" } });

    expect(deviceGetOperatingHours).toHaveBeenCalledTimes(1);
    expect(deviceGetOperatingHours).toHaveBeenCalledWith(4);
    expect(useOperatingHoursStore.getState().currentDeviceId).toBe(4);
    expect(idSelect()).toHaveValue("4");
    expect(await screen.findByText(/마지막 읽기/)).toBeInTheDocument();
    // What the device returned is on screen, under the ID that was picked.
    expect(screen.getAllByText("09:00")).toHaveLength(7);
    expect(screen.getByText("일치")).toBeInTheDocument();
    expect(deviceGetOperatingHours).toHaveBeenCalledTimes(1);
    for (const ipc of NOT_THE_READ) {
      expect(ipc).not.toHaveBeenCalled();
    }
  });

  it("reads nothing more, and sends nothing, when the pane only shows the select", () => {
    render(<DevicePane />);

    expect(idSelect()).toHaveValue("3");
    expect(deviceGetOperatingHours).not.toHaveBeenCalled();
    for (const ipc of NOT_THE_READ) {
      expect(ipc).not.toHaveBeenCalled();
    }
  });

  it("drops the previous device's rows at once, is off while the read runs, then frees up", async () => {
    vi.mocked(deviceGetOperatingHours).mockResolvedValueOnce(STORED);
    render(<DevicePane />);
    fireEvent.click(screen.getByRole("button", { name: /장치 값 다시 읽기$/ }));
    expect(await screen.findByText(/마지막 읽기/)).toBeInTheDocument();
    expect(screen.getAllByText("09:00")).toHaveLength(7);
    const pending = deferred<OperatingHoursDeviceReadDto>();
    vi.mocked(deviceGetOperatingHours).mockReturnValueOnce(pending.promise);

    fireEvent.change(idSelect(), { target: { value: "2" } });

    expect(deviceGetOperatingHours).toHaveBeenLastCalledWith(2);
    expect(idSelect()).toHaveValue("2");
    expect(idSelect()).toBeDisabled();
    expect(screen.queryByText("09:00")).not.toBeInTheDocument();
    expect(screen.queryByText(/마지막 읽기/)).not.toBeInTheDocument();
    expect(screen.getByText("읽기 전")).toBeInTheDocument();

    await act(async () => {
      pending.resolve(STORED);
    });

    await waitFor(() => expect(idSelect()).toBeEnabled());
    expect(screen.getAllByText("09:00")).toHaveLength(7);
    expect(deviceGetOperatingHours).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["a read", { deviceReading: true }],
    ["a single send", { deviceSending: true }],
    ["a batch", { isBatchInProgress: true }],
    ["a compare", { compareBusy: true }],
  ] as const)("is disabled while %s is running, like ‹ ›, and free again afterwards", (_name, busyState) => {
    render(<DevicePane />);
    expect(idSelect()).toBeEnabled();
    expect(screen.getByRole("button", { name: "이전 장치" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "다음 장치" })).toBeEnabled();

    act(() => {
      useOperatingHoursStore.setState(busyState);
    });

    expect(idSelect()).toBeDisabled();
    expect(screen.getByRole("button", { name: "이전 장치" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "다음 장치" })).toBeDisabled();

    act(() => {
      useOperatingHoursStore.setState({
        deviceReading: false,
        deviceSending: false,
        isBatchInProgress: false,
        compareBusy: false,
      });
    });

    expect(idSelect()).toBeEnabled();
    expect(screen.getByRole("button", { name: "이전 장치" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "다음 장치" })).toBeEnabled();
  });

  it("keeps ‹ › in step with the select: each is off at its end of the list", async () => {
    render(<DevicePane />);

    fireEvent.change(idSelect(), { target: { value: "4" } });
    await readSettled();
    expect(screen.getByRole("button", { name: "다음 장치" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "이전 장치" })).toBeEnabled();

    fireEvent.change(idSelect(), { target: { value: "2" } });
    await readSettled();
    expect(screen.getByRole("button", { name: "이전 장치" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "다음 장치" })).toBeEnabled();

    fireEvent.click(screen.getByRole("button", { name: "다음 장치" }));
    expect(idSelect()).toHaveValue("3");
    expect(deviceGetOperatingHours).toHaveBeenLastCalledWith(3);
    await readSettled();
  });

  describe("follows the device range of the pane", () => {
    it("changing either end changes the list, and the selected device stays selected", () => {
      render(<DevicePane />);

      fireEvent.change(rangeInput("to"), { target: { value: "6" } });
      expect(optionLabels()).toEqual(["#02", "#03", "#04", "#05", "#06"]);
      expect(idSelect()).toHaveValue("3");

      fireEvent.change(rangeInput("from"), { target: { value: "3" } });
      expect(optionLabels()).toEqual(["#03", "#04", "#05", "#06"]);
      expect(idSelect()).toHaveValue("3");
      expect(deviceGetOperatingHours).not.toHaveBeenCalled();
    });

    it("a range that leaves the selected device out moves the selection into it — and reads nothing", () => {
      render(<DevicePane />);

      fireEvent.change(rangeInput("to"), { target: { value: "8" } });
      fireEvent.change(rangeInput("from"), { target: { value: "5" } });

      expect(optionLabels()).toEqual(["#05", "#06", "#07", "#08"]);
      expect(useOperatingHoursStore.getState().currentDeviceId).toBe(5);
      expect(idSelect()).toHaveValue("5");
      expect(deviceGetOperatingHours).not.toHaveBeenCalled();
    });

    it("never shows another device than the selected one while the range is half-typed", () => {
      render(<DevicePane />);

      // Clearing the end field reads as 0, so the range 2–0 holds no ID at all.
      fireEvent.change(rangeInput("to"), { target: { value: "" } });

      const selected = useOperatingHoursStore.getState().currentDeviceId;
      expect(optionLabels()).toEqual([`#${intToPaddedId(selected)}`]);
      expect(idSelect()).toHaveValue(String(selected));

      // Typing the new end brings the list back.
      fireEvent.change(rangeInput("to"), { target: { value: "4" } });
      expect(optionLabels()).toEqual(["#02", "#03", "#04"]);
      expect(idSelect()).toHaveValue(String(useOperatingHoursStore.getState().currentDeviceId));
    });

    it("stays a short list when an end holds a huge number, and still holds the selected ID", () => {
      render(<DevicePane />);

      fireEvent.change(rangeInput("to"), { target: { value: "99999999" } });

      // A device ID is 1–254 (the range inputs' own max; the backend refuses 0 and 255).
      // Read once: each read runs the role query over all 253 options.
      const labels = optionLabels();
      expect(labels).toHaveLength(253);
      expect(labels[0]).toBe("#02");
      expect(labels[252]).toBe("#254");
      expect(idSelect()).toHaveValue("3");
    });

    it("lists the selected ID in order even when it is past 254", () => {
      useOperatingHoursStore.setState({ deviceRangeFrom: 250, deviceRangeTo: 300, currentDeviceId: 256 });

      render(<DevicePane />);

      expect(optionLabels()).toEqual(["#250", "#251", "#252", "#253", "#254", "#256"]);
      expect(idSelect()).toHaveValue("256");
    });
  });

  // q10-c3-5: 255 addresses every device at once and 0 is the host — neither is a device, so a
  // range reaching either says so and keeps the range-wide buttons off; nothing is sent.
  it("rejects 255 (and 0) as a range end: says why and turns off the range-wide buttons", () => {
    render(<DevicePane />);

    expect(rangeInput("from")).toHaveAttribute("min", "1");
    expect(rangeInput("to")).toHaveAttribute("max", "254");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "전체 전송" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "전체 비교" })).toBeEnabled();

    fireEvent.change(rangeInput("to"), { target: { value: "255" } });

    expect(screen.getByRole("alert")).toHaveTextContent("장치 번호는 1~254 사이로 입력해 주십시오.");
    expect(rangeInput("to")).toHaveAttribute("aria-invalid", "true");
    expect(rangeInput("from")).not.toHaveAttribute("aria-invalid");
    expect(rangeInput("to")).toHaveAccessibleDescription("장치 번호는 1~254 사이로 입력해 주십시오.");
    expect(screen.getByRole("button", { name: "전체 전송" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "전체 비교" })).toBeDisabled();

    fireEvent.change(rangeInput("to"), { target: { value: "254" } });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "전체 비교" })).toBeEnabled();

    fireEvent.change(rangeInput("from"), { target: { value: "0" } });
    expect(screen.getByRole("alert")).toHaveTextContent("장치 번호는 1~254 사이로 입력해 주십시오.");
    expect(screen.getByRole("button", { name: "전체 비교" })).toBeDisabled();

    for (const ipc of NOT_THE_READ) {
      expect(ipc).not.toHaveBeenCalled();
    }
  });

  it("is labelled in English too, and the IDs read the same", async () => {
    await act(async () => {
      await i18n.changeLanguage("en");
    });

    render(<DevicePane />);

    expect(screen.queryByRole("combobox", { name: "읽을 장치 ID" })).not.toBeInTheDocument();
    expect(idSelect("Device ID to read")).toHaveValue("3");
    expect(
      within(idSelect("Device ID to read"))
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(["#02", "#03", "#04"]);
  });

  it.each(["ko", "en"] as const)(
    "is described in the operating-hours manual under the label the pane shows (%s)",
    (lang) => {
      const strings = lang === "ko" ? koJson : enJson;
      const { body } = getTopic(lang, "operating-hours")!;

      expect(strings.OperatingHours_Device_SelectLabel).not.toBe("");
      expect(body).toContain(strings.OperatingHours_Device_SelectLabel);
    },
  );
});

/**
 * v2 R2 — the device column marks *which* field differs from the edit column (what a send would
 * write), not just the row: a `≠` on the differing value and the field names in the 휴무 cell.
 */
describe("DevicePane — per-field mismatch marks (v2 R2)", () => {
  /** Edit column: every day 09:00–22:00 except a closed Sunday. */
  const SERVER_DAYS: OpsServerDay[] = OPS_DAY_META.map((meta) => ({
    dayKey: meta.key,
    openMinutes: 540,
    closeMinutes: 1320,
    isClosed: meta.key === "SUN",
  }));

  /** Device: Saturday closes at 21:30, Sunday is open 11:00–20:00; the rest match. */
  const DEVICE_DAYS = OPS_DAY_META.map((meta) => {
    const day = { dayKey: meta.key, openMinutes: 540, closeMinutes: 1320, isClosed: false, hasData: true, isDiff: false };
    if (meta.key === "SAT") return { ...day, closeMinutes: 1290, isDiff: true };
    if (meta.key === "SUN") return { ...day, openMinutes: 660, closeMinutes: 1200, isDiff: true };
    return day;
  });

  /** A device row, found by its open time's cell (rows carry no day label). */
  const rows = (container: HTMLElement) =>
    Array.from(container.querySelectorAll<HTMLElement>('div[style*="background-color"]'));

  beforeEach(() => {
    useOperatingHoursStore.getState().reset();
    useOperatingHoursStore.setState({ serverDays: SERVER_DAYS, deviceDays: DEVICE_DAYS, deviceStatusBadge: "diff" });
  });

  it("marks only Saturday's close time, and names the field", () => {
    const { container } = render(<DevicePane />);
    const saturday = rows(container)[5];

    expect(saturday.style.backgroundColor).toBe("var(--ops-diff-highlight)");
    expect(within(saturday).getAllByText("≠")).toHaveLength(1);
    expect(within(saturday).getByText("21:30").parentElement).toHaveTextContent("≠21:30");
    expect(within(saturday).getByText("09:00").parentElement).not.toHaveTextContent("≠");
    expect(within(saturday).getByText("마감 다름")).toHaveAttribute("title", "마감 다름");
  });

  it("marks both of Sunday's times when the 휴무 flag differs, and says so", () => {
    const { container } = render(<DevicePane />);
    const sunday = rows(container)[6];

    expect(within(sunday).getAllByText("≠")).toHaveLength(2);
    expect(within(sunday).getByText("휴무여부 다름")).toBeInTheDocument();
  });

  /** A row's cells after the (`lg:sr-only`) day label: open, close, 휴무. */
  const cells = (row: HTMLElement) => Array.from(row.children).slice(1).map((cell) => cell.textContent);

  it("shows a closed device day as 휴무 in the 휴무 column, with dashes for its times", () => {
    useOperatingHoursStore.setState({
      deviceDays: DEVICE_DAYS.map((day) => (day.dayKey === "SUN" ? { ...day, isClosed: true, isDiff: false } : day)),
    });
    const { container } = render(<DevicePane />);
    const sunday = rows(container)[6];

    expect(cells(sunday)).toEqual(["—", "—", "휴무"]);
    expect(within(sunday).getByText("휴무").closest(".bg-muted")).not.toBeNull();
    expect(within(sunday).queryByText("--:--")).not.toBeInTheDocument();
    expect(within(sunday).queryByText("≠")).not.toBeInTheDocument();
  });

  it("keeps a closed device day's 휴무 when the edit column is open, marked ≠ and naming the field", () => {
    useOperatingHoursStore.setState({
      serverDays: SERVER_DAYS.map((day) => ({ ...day, isClosed: false })),
      deviceDays: DEVICE_DAYS.map((day) => (day.dayKey === "SUN" ? { ...day, isClosed: true, isDiff: true } : day)),
    });
    const { container } = render(<DevicePane />);
    const sunday = rows(container)[6];

    expect(sunday.style.backgroundColor).toBe("var(--ops-diff-highlight)");
    expect(within(sunday).getAllByText("≠")).toHaveLength(1);
    expect(within(sunday).getByText("휴무").parentElement).toHaveTextContent("≠휴무");
    // The field names stay in the hover and for a screen reader.
    expect(within(sunday).getByText("휴무여부 다름")).toHaveClass("sr-only");
    expect(within(sunday).getByText("휴무").closest("[title]")).toHaveAttribute("title", "휴무여부 다름");
  });

  it("shows a matching open day's 휴무 cell as a muted dash, never a check", () => {
    const { container } = render(<DevicePane />);
    const monday = rows(container)[0];

    expect(monday.style.backgroundColor).toBe("transparent");
    expect(within(monday).queryByText("≠")).not.toBeInTheDocument();
    expect(within(monday).queryByText(/다름$/)).not.toBeInTheDocument();
    expect(cells(monday)).toEqual(["09:00", "22:00", "—"]);
    expect(within(monday).getByText("—")).toHaveClass("text-muted-foreground");
    expect(container.querySelector("svg.lucide-check")).toBeNull();
  });

  it("keeps the diff chip, not a dash, in the 휴무 column of a mismatched open day", () => {
    const { container } = render(<DevicePane />);
    const saturday = rows(container)[5];

    expect(cells(saturday)).toEqual(["09:00", "≠21:30", "마감 다름"]);
  });

  it("names the fields in English too", async () => {
    await act(async () => {
      await i18n.changeLanguage("en");
    });
    try {
      render(<DevicePane />);
      expect(screen.getByText(`${enJson.OperatingHours_Compare_DiffField_Close} differ`)).toBeInTheDocument();
    } finally {
      await act(async () => {
        await i18n.changeLanguage("ko");
      });
    }
  });

  it("keeps every write and compare button in the sticky bar, under their old names", () => {
    useOperatingHoursStore.setState({ loadStatus: "loaded", schedule: LOADED_SCHEDULE });
    render(<DevicePane />);

    for (const name of [/이 장치에 보내기$/, /전체 전송$/, /이 장치와 비교$/, /전체 비교$/]) {
      const button = screen.getByRole("button", { name });
      expect(button.closest(".sticky")).not.toBeNull();
      expect(button).toBeEnabled();
    }
    // The re-read stays out of the bar (it only reads), still named in full.
    expect(screen.getByRole("button", { name: "장치 값 다시 읽기" }).closest(".sticky")).toBeNull();
  });
});

/** Spec R3 (N6) — the retry under the bar replaces the rows like the header's load, so over edits it asks first. */
describe("DevicePane — the load retry asks before it replaces edits", () => {
  const LOAD_AGAIN = /서버에서 불러오기$/;

  beforeEach(() => {
    vi.mocked(opsLoadFromServer).mockReset();
    useOperatingHoursStore.getState().reset();
  });

  it("asks over an edited row; 취소 loads nothing, 불러오기 loads once", async () => {
    vi.mocked(opsLoadFromServer).mockResolvedValue({
      success: false,
      fromCache: false,
      message: "Backend is unreachable.",
      code: null,
      schedule: null,
    });
    useOperatingHoursStore.setState({ loadStatus: "error" });
    useOperatingHoursStore.getState().setServerDay("MON", { openMinutes: 630 });
    render(<DevicePane />);

    fireEvent.click(screen.getByRole("button", { name: LOAD_AGAIN }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "서버 값으로 바꾸시겠습니까?" })).getByRole("button", { name: "취소" }));
    expect(opsLoadFromServer).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: LOAD_AGAIN }));
    await act(async () => {
      fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "불러오기" }));
    });
    expect(opsLoadFromServer).toHaveBeenCalledTimes(1);
  });
});

/**
 * v2 R5 — "전체 전송" asks first (which devices, how many, what goes out), and what the device writes and
 * compares did stays on screen: the single send's answer in the UI language, the devices a send-all
 * missed, and the last compare-all with a way back to its dialog.
 */
describe("DevicePane — device write safety and results (v2 R5)", () => {
  const SEND_ALL = /전체 전송$/;

  /** The loaded schedule as the editor shows it: Mon–Fri 09:00–22:00, weekend closed (no edits). */
  const CLEAN_DAYS: OpsServerDay[] = OPS_DAY_META.map((meta) => ({
    dayKey: meta.key,
    openMinutes: 540,
    closeMinutes: 1320,
    isClosed: meta.isWeekend,
  }));
  /** The same with Saturday edited to an open 10:00–18:00. */
  const EDITED_DAYS: OpsServerDay[] = CLEAN_DAYS.map((day) =>
    day.dayKey === "SAT" ? { ...day, openMinutes: 600, closeMinutes: 1080, isClosed: false } : day,
  );

  async function readBackSettled(deviceId = 3) {
    await waitFor(() => expect(deviceGetOperatingHours).toHaveBeenCalledWith(deviceId));
    await waitFor(() => expect(useOperatingHoursStore.getState().deviceReading).toBe(false));
  }

  beforeEach(() => {
    vi.mocked(opsSendToDevice).mockReset();
    vi.mocked(opsSendToDeviceRange).mockReset();
    vi.mocked(opsCompareDeviceRange).mockReset();
    vi.mocked(deviceGetOperatingHours).mockReset();
    vi.mocked(deviceGetOperatingHours).mockResolvedValue({ success: false, schedule: null, message: "no response" });
    useOperatingHoursStore.getState().reset();
    useOperatingHoursStore.setState({
      loadStatus: "loaded",
      schedule: LOADED_SCHEDULE,
      deviceRangeFrom: 2,
      deviceRangeTo: 4,
      currentDeviceId: 3,
      serverDays: CLEAN_DAYS,
    });
  });

  afterEach(async () => {
    await act(async () => {
      await i18n.changeLanguage("ko");
    });
  });

  it("marks 전체 전송 as opening a dialog and sends nothing on the first click", () => {
    render(<DevicePane />);
    const button = screen.getByRole("button", { name: SEND_ALL });
    expect(button).toHaveAttribute("aria-haspopup", "dialog");

    fireEvent.click(button);

    expect(screen.getByRole("dialog", { name: "장치 2–4번에 보내시겠습니까?" })).toBeInTheDocument();
    expect(opsSendToDeviceRange).not.toHaveBeenCalled();
  });

  it("states the range low to high, the device count and all seven days that go out", () => {
    useOperatingHoursStore.setState({ deviceRangeFrom: 10, deviceRangeTo: 1, currentDeviceId: 5 });
    render(<DevicePane />);

    fireEvent.click(screen.getByRole("button", { name: SEND_ALL }));

    const dialog = within(screen.getByRole("dialog", { name: "장치 1–10번에 보내시겠습니까?" }));
    expect(dialog.getByText("범위 안의 장치 10대에 저장된 운영시간을 아래 값으로 덮어씁니다.")).toBeInTheDocument();
    expect(dialog.getByRole("button", { name: "10대에 전송" })).toBeInTheDocument();
    const terms = dialog.getAllByRole("term").map((term) => term.textContent);
    expect(terms).toEqual(["월", "화", "수", "목", "금", "토", "일"]);
    const values = dialog.getAllByRole("definition").map((value) => value.textContent);
    expect(values).toEqual([...Array(5).fill("09:00 – 22:00"), "휴무", "휴무"]);
  });

  it("warns that unsaved edits go out too, only when there are some", () => {
    const { unmount } = render(<DevicePane />);
    fireEvent.click(screen.getByRole("button", { name: SEND_ALL }));
    expect(screen.queryByText("서버에 저장하지 않은 수정 내용도 함께 보냅니다.")).not.toBeInTheDocument();
    unmount();

    act(() => useOperatingHoursStore.setState({ serverDays: EDITED_DAYS }));
    render(<DevicePane />);
    // Under the bar as well as in the dialog.
    expect(screen.getByText("서버에 저장하지 않은 수정 내용도 함께 보냅니다.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: SEND_ALL }));
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByText("서버에 저장하지 않은 수정 내용도 함께 보냅니다.")).toBeInTheDocument();
    expect(dialog.getByText("10:00 – 18:00")).toBeInTheDocument();
  });

  it("starts on 취소; 취소 sends nothing and puts focus back on 전체 전송", () => {
    render(<DevicePane />);
    const button = screen.getByRole("button", { name: SEND_ALL });
    button.focus();
    fireEvent.click(button);

    const cancel = within(screen.getByRole("dialog")).getByRole("button", { name: "취소" });
    expect(cancel).toHaveFocus();
    fireEvent.click(cancel);

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(button).toHaveFocus();
    expect(opsSendToDeviceRange).not.toHaveBeenCalled();
    expect(deviceGetOperatingHours).not.toHaveBeenCalled();
  });

  it("treats Escape as 취소", () => {
    render(<DevicePane />);
    fireEvent.click(screen.getByRole("button", { name: SEND_ALL }));

    fireEvent.keyDown(document, { key: "Escape" });

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(opsSendToDeviceRange).not.toHaveBeenCalled();
  });

  it("sends once on confirm and closes the dialog", async () => {
    vi.mocked(opsSendToDeviceRange).mockResolvedValue([]);
    render(<DevicePane />);
    fireEvent.click(screen.getByRole("button", { name: SEND_ALL }));

    confirmSendAll();

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(opsSendToDeviceRange).toHaveBeenCalledTimes(1);
    expect(opsSendToDeviceRange).toHaveBeenCalledWith(2, 4, expect.any(Array));
    await readBackSettled();
  });

  it("asks in English too", async () => {
    await act(async () => {
      await i18n.changeLanguage("en");
    });
    render(<DevicePane />);
    fireEvent.click(screen.getByRole("button", { name: "Send to all" }));

    const dialog = within(screen.getByRole("dialog", { name: "Send to devices 2–4?" }));
    expect(dialog.getByRole("button", { name: "Send to 3 device(s)" })).toBeInTheDocument();
    expect(dialog.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
  });

  it("lists the devices a send-all missed; a chip selects and reads that device", async () => {
    vi.mocked(opsSendToDeviceRange).mockResolvedValue([
      { deviceId: 2, success: false, checksum: 0, message: "Checksum mismatch." },
      { deviceId: 3, success: true, checksum: 9, message: "OK" },
      { deviceId: 4, success: false, checksum: 0, message: "No response." },
    ]);
    render(<DevicePane />);
    fireEvent.click(screen.getByRole("button", { name: SEND_ALL }));
    confirmSendAll();

    // Partial: warning tone (not success), and the devices that missed it listed as chips.
    expect(await screen.findByText(/^1\/3대 적용 완료 · \d{2}:\d{2}$/)).toHaveAttribute("data-tone", "warning");
    expect(screen.getByText("실패:")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "#02" })).toBeInTheDocument();
    await readBackSettled();
    expect(screen.queryByRole("button", { name: /^#03/ })).not.toBeInTheDocument();

    expect(screen.getByRole("button", { name: "#04" })).toHaveAttribute("title", "#04에 보내지 못했습니다");
    fireEvent.click(screen.getByRole("button", { name: "#04" }));

    expect(useOperatingHoursStore.getState().currentDeviceId).toBe(4);
    await readBackSettled(4);
  });

  it("clears the missed devices when the next send-all starts", async () => {
    useOperatingHoursStore.setState({ batchSendResults: [{ deviceId: 2, success: false }], batchResultMessage: "0/1" });
    const pending = deferred<OperatingHoursWriteResultDto[]>();
    vi.mocked(opsSendToDeviceRange).mockReturnValueOnce(pending.promise);
    render(<DevicePane />);
    expect(screen.getByRole("button", { name: /^#02/ })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: SEND_ALL }));
    confirmSendAll();

    await waitFor(() => expect(screen.queryByRole("button", { name: /^#02/ })).not.toBeInTheDocument());
    await act(async () => {
      pending.resolve([]);
    });
    await readBackSettled();
  });

  it("shows a compare-all's bar as running without a value, then keeps its result reachable", async () => {
    const pending = deferred<Awaited<ReturnType<typeof opsCompareDeviceRange>>>();
    vi.mocked(opsCompareDeviceRange).mockReturnValueOnce(pending.promise);
    // A previous send left the bar's numbers at 100%; a compare must not show them.
    useOperatingHoursStore.setState({ batchDone: 3, batchTotal: 3 });
    render(<DevicePane />);

    fireEvent.click(screen.getByRole("button", { name: /전체 비교$/ }));

    expect(await screen.findByText("일괄 비교 중...")).toBeInTheDocument();
    expect(screen.getByRole("progressbar")).not.toHaveAttribute("aria-valuenow");
    // The caption is the shared Progress label (t19-c16b): it names the bar; no percent while it has no value.
    expect(screen.getByRole("progressbar", { name: "일괄 비교 중..." })).toBeInTheDocument();
    expect(screen.queryByText("100%")).not.toBeInTheDocument();

    await act(async () => {
      pending.resolve([
        { deviceId: 2, status: "match", days: [], message: "", deviceTimezoneOffsetMinutes: null, expectedTimezoneOffsetMinutes: null, timezoneOffsetMismatch: false },
        { deviceId: 3, status: "diff", days: [], message: "", deviceTimezoneOffsetMinutes: null, expectedTimezoneOffsetMinutes: null, timezoneOffsetMismatch: false },
        { deviceId: 4, status: "error", days: [], message: "No response.", deviceTimezoneOffsetMinutes: null, expectedTimezoneOffsetMinutes: null, timezoneOffsetMismatch: false },
      ]);
    });
    expect(useOperatingHoursStore.getState().compareOpen).toBe(true);
    act(() => useOperatingHoursStore.getState().closeCompare());

    expect(screen.getByText(/^최근 전체 비교 · \d\d:\d\d:\d\d$/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "#02 일치" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "#03 불일치" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "#04 응답 없음" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "결과 다시 보기" }));
    expect(useOperatingHoursStore.getState().compareOpen).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "#04 응답 없음" }));
    expect(useOperatingHoursStore.getState().currentDeviceId).toBe(4);
    await readBackSettled(4);
  });

  it("has no compare-all line before one has run, nor after a single compare replaces it", () => {
    useOperatingHoursStore.setState({
      compareResults: [{ deviceId: 3, status: "match", days: [], message: "", deviceTimezoneOffsetMinutes: null, expectedTimezoneOffsetMinutes: null, timezoneOffsetMismatch: false }],
      compareFinishedAt: null,
    });
    render(<DevicePane />);
    expect(screen.queryByText(/최근 전체 비교/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "결과 다시 보기" })).not.toBeInTheDocument();
  });

  it("says a single send's outcome in English, with the device's words as the hover text", async () => {
    await act(async () => {
      await i18n.changeLanguage("en");
    });
    vi.mocked(opsSendToDevice).mockResolvedValue({ deviceId: 3, success: false, checksum: 7, message: "Checksum mismatch." });
    render(<DevicePane />);

    fireEvent.click(screen.getByRole("button", { name: "Send to this device" }));

    expect(await screen.findByText("Could not send to #03")).toHaveAttribute("title", "Checksum mismatch.");
    await readBackSettled();
  });
});

/**
 * q10-c8-4 (N-1) — every device row carries its day. At 960 px (below `lg`) the panes stack and the label is seen;
 * from `lg` it is `sr-only`. jsdom applies no media queries, so the width rule is pinned through the classes, and
 * the accessible name — the same at every width — is checked for real.
 */
describe("DevicePane — batch send progress caption (t19-c16b)", () => {
  beforeEach(() => {
    useOperatingHoursStore.getState().reset();
  });

  it("captions a running send-all with the shared Progress label and percent", () => {
    render(<DevicePane />);
    act(() => {
      useOperatingHoursStore.setState({ isBatchInProgress: true, batchLabel: "send", batchDone: 1, batchTotal: 4 });
    });
    expect(screen.getByRole("progressbar", { name: "일괄 전송 중..." })).toHaveAttribute("aria-valuenow", "25");
    expect(screen.getByText("25%")).toBeInTheDocument();
  });
});

describe("DevicePane — day label on every row (q10-c8-4)", () => {
  beforeEach(() => {
    useOperatingHoursStore.getState().reset();
  });

  afterEach(async () => {
    await act(async () => {
      await i18n.changeLanguage("ko");
    });
  });

  it("names each device row by its day, 월..일, seen below lg and sr-only from lg", () => {
    render(<DevicePane />);

    const days = ["월", "화", "수", "목", "금", "토", "일"];
    for (const day of days) {
      const row = screen.getByRole("group", { name: day });
      expect(row).toHaveTextContent("--:--");
      const label = within(row).getByText(day);
      expect(label).toHaveClass("lg:sr-only");
      expect(label).not.toHaveClass("sr-only");
      expect(label).toBeVisible();
    }
    // The header names the column only while it is a column (below lg).
    expect(screen.getByText("요일")).toHaveClass("lg:hidden");
  });

  it("names the rows in English too", async () => {
    await act(async () => {
      await i18n.changeLanguage("en");
    });
    render(<DevicePane />);

    for (const day of ["Mon", "Sun"]) {
      expect(screen.getByRole("group", { name: day })).toBeInTheDocument();
    }
  });
});
