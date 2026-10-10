import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { useOperatingHoursStore } from "@/stores/operatingHoursStore";
import { ServerPane } from "./ServerPane";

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
 * `architecture.md` §10-9 — the cache fallback is only half a feature if the operator cannot tell
 * a cached schedule from a live one (`OperatingHoursSyncViewModel.cs:318-320`). The Rust half of
 * the fallback (`ops_cache::load` behind `load_cache_or_failure`) is pinned by
 * `acc-core/tests/operating_hours_cache.rs`; the store flag by `operatingHoursStore.test.ts`.
 * This is the last link: the flag has to reach the screen.
 */
describe("ServerPane — cache fallback is visible (architecture.md §10-9)", () => {
  beforeEach(() => {
    useOperatingHoursStore.getState().reset();
  });

  it("says the schedule came from the cache when the server read fell back", () => {
    useOperatingHoursStore.setState({
      loadStatus: "loaded",
      isFromCache: true,
      serverStatusMessage: "Loaded operating hours from local cache.",
    });

    render(<ServerPane />);

    expect(
      screen.getByText("캐시에서 로드됨 · Loaded operating hours from local cache."),
    ).toBeInTheDocument();
    expect(screen.queryByText(/서버에서 로드됨/)).not.toBeInTheDocument();
  });

  it("says the schedule came from the server when it did", () => {
    useOperatingHoursStore.setState({
      loadStatus: "loaded",
      isFromCache: false,
      serverStatusMessage: "Loaded operating hours from server.",
    });

    render(<ServerPane />);

    expect(
      screen.getByText("서버에서 로드됨 · Loaded operating hours from server."),
    ).toBeInTheDocument();
    expect(screen.queryByText(/캐시에서 로드됨/)).not.toBeInTheDocument();
  });

  it("claims neither source while nothing is loaded", () => {
    render(<ServerPane />);

    expect(screen.queryByText(/캐시에서 로드됨/)).not.toBeInTheDocument();
    expect(screen.queryByText(/서버에서 로드됨/)).not.toBeInTheDocument();
  });

  it("shows the failure message when there was no cache to fall back to", () => {
    useOperatingHoursStore.setState({
      loadStatus: "error",
      isFromCache: false,
      serverStatusMessage: "Backend store id is not selected.",
      serverStatusCode: "store_not_selected",
    });

    render(<ServerPane />);

    expect(
      screen.getByText("매장 ID가 선택되지 않았습니다. 매장·서버 설정에서 매장을 선택하고 저장하세요."),
    ).toBeInTheDocument();
    expect(screen.queryByText("Backend store id is not selected.")).not.toBeInTheDocument();
    expect(screen.queryByText(/캐시에서 로드됨/)).not.toBeInTheDocument();
  });

  it("shows the raw message for an unknown/null code", () => {
    useOperatingHoursStore.setState({
      loadStatus: "error",
      isFromCache: false,
      serverStatusMessage: "Backend response body is empty.",
      serverStatusCode: null,
    });

    render(<ServerPane />);

    expect(screen.getByText("Backend response body is empty.")).toBeInTheDocument();
  });
});

/**
 * `OpsServerPanelBorderBrush` parity (Phase 42) — the pane's top accent border must come from the
 * theme-aware token, not a light-only Tailwind hex literal.
 */
describe("ServerPane — panel border token (OpsServerPanelBorderBrush parity)", () => {
  beforeEach(() => {
    useOperatingHoursStore.getState().reset();
  });

  it("uses the --ops-server-panel-border token instead of a hardcoded hex", () => {
    const { container } = render(<ServerPane />);

    const section = container.querySelector("section");
    expect(section?.className).toContain("border-t-[var(--ops-server-panel-border)]");
    expect(section?.className).not.toContain("#22c55e");
  });
});

/**
 * `OpsServerAccentBrush` parity (Phase 43) — the SERVER caption chip and the load-from-server
 * button foreground must come from the theme-aware accent token.
 */
describe("ServerPane — accent token (OpsServerAccentBrush parity)", () => {
  beforeEach(() => {
    useOperatingHoursStore.getState().reset();
  });

  it("colors the SERVER caption chip with --ops-server-accent", () => {
    render(<ServerPane />);

    expect(screen.getByText("서버 · 화면").className).toContain("text-[var(--ops-server-accent)]");
  });
});

/**
 * GUI review (ACC IA renewal, polish P2) — the load-from-server button previously paired
 * `--ops-server-accent` text on `--ops-server-load-bg`, which reads as green-on-dark-green (WCAG
 * contrast ~3.9:1, below the 4.5:1 AA threshold for normal text). White text on the same dark
 * background clears AA comfortably in both themes.
 */
describe("ServerPane — load button text contrast (polish P2)", () => {
  beforeEach(() => {
    useOperatingHoursStore.getState().reset();
  });

  it("colors the load-from-server button text white for contrast", () => {
    render(<ServerPane />);

    const className = screen.getByRole("button", { name: /서버에서 불러오기$/ }).className;
    expect(className).toContain("text-white");
    expect(className).not.toContain("text-[var(--ops-server-accent)]");
  });
});

/**
 * Static XAML Border Background literal parity (Phase 52) — the SERVER caption chip background
 * must come from --ops-server-chip-bg instead of a hardcoded Tailwind hex.
 */
describe("ServerPane — chip background token (OperatingHoursSyncPage.xaml:139 Border Background parity)", () => {
  beforeEach(() => {
    useOperatingHoursStore.getState().reset();
  });

  it("colors the SERVER caption chip background with --ops-server-chip-bg", () => {
    render(<ServerPane />);

    const className = screen.getByText("서버 · 화면").className;
    expect(className).toContain("bg-[var(--ops-server-chip-bg)]");
    expect(className).not.toContain("bg-[#223a2b]");
  });
});

/**
 * Static XAML Button Background literal parity (Phase 59) — the load-from-server button fill
 * must come from --ops-server-load-bg instead of being left unspecified / a hardcoded hex.
 */
describe("ServerPane — load button background token (OperatingHoursSyncPage.xaml:166 Background parity)", () => {
  beforeEach(() => {
    useOperatingHoursStore.getState().reset();
  });

  it("fills the load-from-server button with --ops-server-load-bg", () => {
    render(<ServerPane />);

    const className = screen.getByRole("button", { name: /서버에서 불러오기$/ }).className;
    expect(className).toContain("bg-[var(--ops-server-load-bg)]");
    expect(className).not.toContain("bg-[#173922]");
  });

  it("does not put the load button's background on the push-to-server button", () => {
    render(<ServerPane />);

    expect(screen.getByRole("button", { name: /서버로 전송$/ }).className).not.toContain(
      "ops-server-load-bg",
    );
  });
});

/**
 * `OperatingHoursSyncPage.xaml:170`/`:178` `FontIcon` parity (Phase 61) — the Load/Push buttons
 * must lead with an icon, matching the WinUI `FontIcon`+`TextBlock` `StackPanel`, not text-only
 * labels. Segoe Fluent E896/E898 are now the lucide `Download`/`Upload` icons (ACC UX renewal P0).
 */
describe("ServerPane — action icons (OperatingHoursSyncPage.xaml:170/:178 FontIcon parity)", () => {
  beforeEach(() => {
    useOperatingHoursStore.getState().reset();
  });

  it("shows the Download icon on the load-from-server button", () => {
    render(<ServerPane />);

    expect(
      screen.getByRole("button", { name: /서버에서 불러오기$/ }).querySelector("svg.lucide-download"),
    ).toBeInTheDocument();
  });

  it("shows the Upload icon on the push-to-server button", () => {
    render(<ServerPane />);

    expect(
      screen.getByRole("button", { name: /서버로 전송$/ }).querySelector("svg.lucide-upload"),
    ).toBeInTheDocument();
  });
});
