import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { TitleBar } from "./TitleBar";
import { connectionInitialState, useConnectionStore } from "@/stores/connectionStore";

const getAppVersion = vi.fn();
const minimize = vi.fn();
const toggleMaximize = vi.fn();
const close = vi.fn();

// `ServerChip` mounts `useTrafficEvents()`, which calls `listen()` — rejected, not mocked away,
// since the hook already swallows that rejection outside a Tauri webview.
const navigateMock = vi.fn();
vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router-dom")>();
  return { ...actual, useNavigate: () => navigateMock };
});

vi.mock("@/ipc/app", () => ({
  getAppVersion: (...args: unknown[]) => getAppVersion(...args),
}));

vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ minimize, toggleMaximize, close }),
}));

// `TitleBar` now always mounts `TimeSyncBadge`, whose `hydrate()` hits these two IPC calls — kept
// rejecting so the suite stays quiet; `hydrate()` swallows the rejection itself. It also always
// mounts `ConnectionPanel`, hence the `setVirtualMode`/`@/ipc/serial` mocks below.
vi.mock("@/ipc/settings", () => ({
  getAppSettings: vi.fn().mockRejectedValue(new Error("no backend")),
  getTimeSyncStatus: vi.fn().mockRejectedValue(new Error("no backend")),
  setVirtualMode: vi.fn(),
}));

// Rejected, not resolved — a resolved `serialStatus()` would overwrite the `status`/`error` this
// suite sets directly on `useConnectionStore` before the panel's own mount effect gets a chance.
vi.mock("@/ipc/serial", () => ({
  listSerialPorts: vi.fn().mockRejectedValue(new Error("no backend")),
  serialConnect: vi.fn(),
  serialDisconnect: vi.fn(),
  serialStatus: vi.fn().mockRejectedValue(new Error("no backend")),
}));

/** Flushes the resolved/rejected `app_version` IPC call. */
async function flushIpc() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

function renderTitleBar() {
  return render(
    <MemoryRouter>
      <TitleBar />
    </MemoryRouter>,
  );
}

describe("TitleBar", () => {
  beforeEach(() => {
    getAppVersion.mockReset().mockResolvedValue("1.1.17");
    minimize.mockReset();
    toggleMaximize.mockReset();
    close.mockReset();
    navigateMock.mockReset();
    useConnectionStore.setState(connectionInitialState);
  });

  afterEach(() => {
    getAppVersion.mockReset();
  });

  it("styles the Close button hover with --titlebar-close-hover, not hover:bg-red-500", async () => {
    renderTitleBar();
    await flushIpc();

    const closeButton = screen.getByRole("button", { name: "Close" });
    expect(closeButton.className).toContain("titlebar-close-hover");
    expect(closeButton.className).not.toContain("bg-red-500");
  });

  it("calls the Tauri close IPC when the Close button is clicked", async () => {
    renderTitleBar();
    await flushIpc();

    fireEvent.click(screen.getByRole("button", { name: "Close" }));

    expect(close).toHaveBeenCalledTimes(1);
  });

  it("styles the Minimize button hover with --titlebar-caption-hover, not hover:bg-black/10", async () => {
    renderTitleBar();
    await flushIpc();

    const minimizeButton = screen.getByRole("button", { name: "Minimize" });
    expect(minimizeButton.className).toContain("titlebar-caption-hover");
    expect(minimizeButton.className).not.toContain("bg-black/10");
  });

  it("styles the Maximize button hover with --titlebar-caption-hover, not hover:bg-black/10", async () => {
    renderTitleBar();
    await flushIpc();

    const maximizeButton = screen.getByRole("button", { name: "Maximize" });
    expect(maximizeButton.className).toContain("titlebar-caption-hover");
    expect(maximizeButton.className).not.toContain("bg-black/10");
  });

  it("calls the Tauri minimize/toggleMaximize IPC when Minimize/Maximize are clicked", async () => {
    renderTitleBar();
    await flushIpc();

    fireEvent.click(screen.getByRole("button", { name: "Minimize" }));
    fireEvent.click(screen.getByRole("button", { name: "Maximize" }));

    expect(minimize).toHaveBeenCalledTimes(1);
    expect(toggleMaximize).toHaveBeenCalledTimes(1);
  });

  it("marks the operator status bar offline when the connection is disconnected", async () => {
    useConnectionStore.setState(connectionInitialState);
    renderTitleBar();
    await flushIpc();

    const bar = screen.getByTestId("operator-status-bar");
    expect(bar.className).toContain("status-offline");
    expect(bar).toHaveStyle({ color: "var(--status-offline)" });
  });

  it("does not mark the operator status bar offline when connected", async () => {
    useConnectionStore.setState({
      ...connectionInitialState,
      status: { connected: true, port: "COM3", baudRate: 115_200, virtualMode: false },
    });
    renderTitleBar();
    await flushIpc();

    const bar = screen.getByTestId("operator-status-bar");
    expect(bar.className).not.toContain("status-offline");
  });

  it("shows the connection error on the status bar even while the panel is closed", async () => {
    useConnectionStore.setState({ ...connectionInitialState, error: "연결 실패" });
    renderTitleBar();
    await flushIpc();

    const errorText = screen.getByTestId("connection-error");
    expect(errorText).toHaveTextContent("연결 실패");
    expect(errorText.className).toContain("text-[var(--conn-critical)]");
  });

  it("renders the 매뉴얼 button immediately after the version badge and navigates to /manual", async () => {
    renderTitleBar();
    await flushIpc();

    const versionButton = screen.getByRole("button", { name: "v1.1.17" });
    const manualButton = screen.getByRole("button", { name: "매뉴얼" });
    expect(versionButton.nextElementSibling).toBe(manualButton);

    fireEvent.click(manualButton);

    expect(navigateMock).toHaveBeenCalledWith("/manual");
  });

  it("renders the server chip and navigates to /diagnostics/status with autoRun when clicked while offline", async () => {
    renderTitleBar();
    await flushIpc();

    fireEvent.click(screen.getByRole("button", { name: /서버 오프라인/ }));

    expect(navigateMock).toHaveBeenCalledWith("/diagnostics/status", { state: { autoRun: true } });
  });

  it("renders the clock chip and navigates to /diagnostics/status when clicked", async () => {
    renderTitleBar();
    await flushIpc();

    fireEvent.click(screen.getByRole("button", { name: /PC 시계 사용 중/ }));

    expect(navigateMock).toHaveBeenCalledWith("/diagnostics/status");
  });

  it("always renders 전체 정지, even while disconnected", async () => {
    useConnectionStore.setState(connectionInitialState);
    renderTitleBar();
    await flushIpc();

    expect(screen.getByRole("button", { name: "전체 정지" })).toBeInTheDocument();
  });

  it("Escape opens the stop-all confirm dialog when none is open", async () => {
    renderTitleBar();
    await flushIpc();

    fireEvent.keyDown(document, { key: "Escape" });

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "정지" })).toBeInTheDocument();
  });

  it("Escape does not stack a second dialog, and closes the confirm without reopening it on the same keystroke", async () => {
    renderTitleBar();
    await flushIpc();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.getAllByRole("dialog")).toHaveLength(1);

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryAllByRole("dialog")).toHaveLength(0);
  });
});
