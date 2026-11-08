import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  deviceGetOperatingHours,
  opsSendToDevice,
  opsSendToDeviceRange,
} from "@/ipc/operatingHours";
import { useOperatingHoursStore, type OpsServerDay } from "@/stores/operatingHoursStore";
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

/**
 * `OpsDeviceStatusBadgeToBrushConverter` parity (Phase 33) — solid token background + white label,
 * not the alpha-bg/dark-text Tailwind map `BADGE_CLASS` used to render.
 */
describe("DevicePane — status badge (OpsDeviceStatusBadgeToBrushConverter parity)", () => {
  beforeEach(() => {
    useOperatingHoursStore.getState().reset();
  });

  it.each([
    ["idle", "var(--ops-idle)"],
    ["ok", "var(--ops-match)"],
    ["diff", "var(--ops-diff)"],
    ["err", "var(--ops-error)"],
  ] as const)("colors the %s badge with %s and white text", (deviceStatusBadge, expectedToken) => {
    useOperatingHoursStore.setState({ deviceStatusBadge });

    const { container } = render(<DevicePane />);

    const badge = container.querySelector(".rounded-full");
    expect(badge).not.toBeNull();
    expect((badge as HTMLElement).style.backgroundColor).toBe(expectedToken);
    expect((badge as HTMLElement).className).toContain("text-white");

    expect(container.innerHTML).not.toContain("bg-[#4ade80]/20");
    expect(container.innerHTML).not.toContain("bg-[#fbbf24]/20");
    expect(container.innerHTML).not.toContain("bg-[#ef4444]/20");
  });
});

/**
 * `OpsDevicePanelBorderBrush` parity (Phase 42) — React previously painted `#60a5fa` in every
 * theme; the XAML dark dictionary uses `#3b82f6`, so the pane must reference the theme-aware token
 * instead of a light-only Tailwind hex literal.
 */
describe("DevicePane — panel border token (OpsDevicePanelBorderBrush parity)", () => {
  beforeEach(() => {
    useOperatingHoursStore.getState().reset();
  });

  it("uses the --ops-device-panel-border token instead of a hardcoded hex", () => {
    const { container } = render(<DevicePane />);

    const section = container.querySelector("section");
    expect(section?.className).toContain("border-t-[var(--ops-device-panel-border)]");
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

  it("colors the DEVICE caption chip with --ops-device-accent", () => {
    render(<DevicePane />);

    expect(screen.getByText("장치").className).toContain("text-[var(--ops-device-accent)]");
  });
});

/**
 * GUI review (ACC IA renewal, polish P2) — the send-to-current-device button previously paired
 * `--ops-device-accent` text on `--ops-device-send-one-bg`, which reads as blue-on-dark-blue (WCAG
 * contrast ~1.6:1, far below the 4.5:1 AA threshold). White text on the same dark background
 * clears AA comfortably in both themes.
 */
describe("DevicePane — send-one button text contrast (polish P2)", () => {
  beforeEach(() => {
    useOperatingHoursStore.getState().reset();
  });

  it("colors the send-to-current-device button text white for contrast", () => {
    render(<DevicePane />);

    const className = screen.getByRole("button", { name: /이 장치에 보내기$/ }).className;
    expect(className).toContain("text-white");
    expect(className).not.toContain("text-[var(--ops-device-accent)]");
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
 * `OpsWarningBrush` parity (Phase 57) — Compare-all's BorderBrush/Foreground bindings
 * (`OperatingHoursSyncPage.xaml:623-635`) must come from the theme-aware warning token; the
 * adjacent Compare-one button has no OpsWarningBrush binding and stays the plain outline default.
 */
describe("DevicePane — Compare-all warning chrome (OpsWarningBrush parity)", () => {
  beforeEach(() => {
    useOperatingHoursStore.getState().reset();
  });

  it("colors the Compare-all button border and text with --ops-warning", () => {
    render(<DevicePane />);

    const className = screen.getByRole("button", { name: /전체 비교$/ }).className;
    expect(className).toContain("border-[var(--ops-warning)]");
    expect(className).toContain("text-[var(--ops-warning)]");
  });

  it("leaves the Compare-one button without the warning token", () => {
    render(<DevicePane />);

    expect(screen.getByRole("button", { name: /이 장치와 비교$/ }).className).not.toContain("ops-warning");
  });
});

/**
 * Static XAML Button Background literal parity (Phase 60) — Send-one/Send-all's
 * (`OperatingHoursSyncPage.xaml:576`/`:590`) Background bindings must come from the dedicated
 * send-fill tokens instead of a hardcoded Tailwind hex; the adjacent Compare buttons have no
 * send-fill token.
 */
describe("DevicePane — send button fill tokens (static Background literal parity)", () => {
  beforeEach(() => {
    useOperatingHoursStore.getState().reset();
  });

  it("colors the send-to-current-device button background with --ops-device-send-one-bg", () => {
    render(<DevicePane />);

    const className = screen.getByRole("button", { name: /이 장치에 보내기$/ }).className;
    expect(className).toContain("bg-[var(--ops-device-send-one-bg)]");
    expect(className).not.toContain("bg-[#1d4f86]");
  });

  it("colors the send-to-all-devices button background with --ops-device-send-all-bg", () => {
    render(<DevicePane />);

    const className = screen.getByRole("button", { name: /전체 전송$/ }).className;
    expect(className).toContain("bg-[var(--ops-device-send-all-bg)]");
    expect(className).not.toContain("bg-[#3b82f6]");
  });

  it("leaves the Compare buttons without the send-fill tokens", () => {
    render(<DevicePane />);

    expect(screen.getByRole("button", { name: /전체 비교$/ }).className).not.toContain("ops-device-send");
    expect(screen.getByRole("button", { name: /이 장치와 비교$/ }).className).not.toContain("ops-device-send");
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
    vi.mocked(deviceGetOperatingHours).mockReset();
    // The device does not answer the read-back, which keeps the badge logic out of these tests.
    vi.mocked(deviceGetOperatingHours).mockResolvedValue({
      success: false,
      schedule: null,
      message: "no response",
    });
    useOperatingHoursStore.getState().reset();
    useOperatingHoursStore.setState({
      deviceRangeFrom: 2,
      deviceRangeTo: 4,
      currentDeviceId: 3,
      serverDays: SERVER_DAYS,
    });
  });

  it("offers both send buttons under the 전송 group, enabled and untouched until pressed", () => {
    render(<DevicePane />);

    expect(screen.getByText("전송")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /이 장치에 보내기$/ })).toBeEnabled();
    expect(screen.getByRole("button", { name: /전체 전송$/ })).toBeEnabled();
    expect(opsSendToDevice).not.toHaveBeenCalled();
    expect(opsSendToDeviceRange).not.toHaveBeenCalled();
  });

  it("sends the schedule on screen to the current device and shows the device's answer", async () => {
    vi.mocked(opsSendToDevice).mockResolvedValue({ deviceId: 3, success: true, checksum: 9, message: "OK" });
    render(<DevicePane />);

    fireEvent.click(screen.getByRole("button", { name: /이 장치에 보내기$/ }));

    expect(await screen.findByText("OK")).toBeInTheDocument();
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

    expect(await screen.findByText("Checksum mismatch.")).toBeInTheDocument();
    await readBackSettled();
  });

  it("shows the error when the send itself fails", async () => {
    vi.mocked(opsSendToDevice).mockRejectedValue(new Error("Serial port is not connected."));
    render(<DevicePane />);

    fireEvent.click(screen.getByRole("button", { name: /이 장치에 보내기$/ }));

    expect(await screen.findByText("Serial port is not connected.")).toBeInTheDocument();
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

    expect(await screen.findByText("일괄 완료 · 2/3 성공")).toBeInTheDocument();
    expect(opsSendToDeviceRange).toHaveBeenCalledTimes(1);
    expect(opsSendToDeviceRange).toHaveBeenCalledWith(2, 4, SENT_DAYS);
    await readBackSettled();
  });
});
