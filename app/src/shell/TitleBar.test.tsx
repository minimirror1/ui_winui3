import { describeBackendError } from "@/ipc/backendErrors";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { ROUTER_FUTURE } from "@/routerFuture";
import { TitleBar } from "./TitleBar";
import i18n from "@/i18n";
import { connectionInitialState, useConnectionStore } from "@/stores/connectionStore";
import { useDeviceStore } from "@/stores/deviceStore";
import { makeDevice } from "@/test/fixtures";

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
    <MemoryRouter future={ROUTER_FUTURE}>
      <TitleBar guardLeave={(leave) => leave()} />
    </MemoryRouter>,
  );
}

/**
 * Mirror of the decision logic in Tauri 2.12.1's `src/window/scripts/drag.js` (the script the
 * runtime injects into every webview): given the element a left-button mousedown landed on, does it
 * start `start_dragging` (single click) / `internal_toggle_maximize` (double click)? Kept in step
 * with the pinned `tauri` version in `Cargo.lock` — `src/test/window-chrome.test.ts` fails if that
 * drops below the version this was read from.
 */
const CLICKABLE_TAGS = new Set(["A", "BUTTON", "INPUT", "SELECT", "TEXTAREA", "LABEL", "SUMMARY"]);
const INTERACTIVE_ROLES = new Set([
  "button",
  "link",
  "menuitem",
  "tab",
  "checkbox",
  "radio",
  "switch",
  "option",
]);

function isClickableElement(el: HTMLElement): boolean {
  return (
    CLICKABLE_TAGS.has(el.tagName) ||
    (el.hasAttribute("contenteditable") && el.getAttribute("contenteditable") !== "false") ||
    (el.hasAttribute("tabindex") && el.getAttribute("tabindex") !== "-1") ||
    INTERACTIVE_ROLES.has(el.getAttribute("role") ?? "")
  );
}

function startsWindowDrag(target: Element): boolean {
  const path: Element[] = [];
  for (let el: Element | null = target; el; el = el.parentElement) {
    path.push(el);
  }
  for (const el of path) {
    if (!(el instanceof HTMLElement)) continue;
    const attr = el.getAttribute("data-tauri-drag-region");
    if (isClickableElement(el) && attr === null) return false;
    if (attr === null) continue;
    if (attr === "false") return false;
    if (attr === "deep") return true;
    if (attr === "" || attr === "true") return el === path[0];
  }
  return false;
}

const CONTROL_SELECTOR = "button, a, input, select, textarea, [role='button']";

function descendantsOf(root: Element): Element[] {
  return Array.from(root.querySelectorAll("*"));
}

const CONNECT_ERROR = {
  ...describeBackendError("failed to open serial port COM3: Device or resource busy"),
  operation: "connect" as const,
};
const LAST_CONNECT = { port: "COM3", baudRate: 115_200, virtualMode: false };

describe("TitleBar drag region", () => {
  beforeEach(() => {
    getAppVersion.mockReset().mockResolvedValue("1.1.17");
    navigateMock.mockReset();
    useConnectionStore.setState(connectionInitialState);
  });

  async function renderBar() {
    const { container } = renderTitleBar();
    await flushIpc();
    const header = container.querySelector("header") as HTMLElement;
    return { header };
  }

  it("makes the whole bar one deep drag region", async () => {
    const { header } = await renderBar();

    expect(header).toHaveAttribute("data-tauri-drag-region", "deep");
  });

  it("sets no drag attribute on any wrapper below the header — a bare one would block its children from dragging", async () => {
    const { header } = await renderBar();

    expect(header.querySelectorAll("[data-tauri-drag-region]")).toHaveLength(0);
  });

  it("starts a window drag from the bar itself, the grip, the title text and the status bar's empty and text areas", async () => {
    useConnectionStore.setState({ ...connectionInitialState, error: CONNECT_ERROR, lastConnect: LAST_CONNECT });
    const { header } = await renderBar();

    const grip = screen.getByTestId("titlebar-grip");
    const title = screen.getByText("애니메트로닉스 제어 센터");
    const statusBar = screen.getByTestId("operator-status-bar");

    expect(startsWindowDrag(header)).toBe(true);
    expect(startsWindowDrag(grip)).toBe(true);
    expect(startsWindowDrag(grip.firstElementChild as Element)).toBe(true);
    expect(startsWindowDrag(title)).toBe(true);
    expect(startsWindowDrag(statusBar)).toBe(true);
    expect(startsWindowDrag(screen.getByTestId("connection-error"))).toBe(true);
    expect(startsWindowDrag(screen.getByText(/^장치 /))).toBe(true);
  });

  it("never starts a drag from an interactive control or anything inside one", async () => {
    const { header } = await renderBar();

    const controls = Array.from(header.querySelectorAll(CONTROL_SELECTOR));
    // version, manual, port trigger, server chip, clock chip, 전체 정지, minimize/maximize/close
    expect(controls.length).toBeGreaterThanOrEqual(9);
    for (const control of controls) {
      expect(startsWindowDrag(control), control.outerHTML).toBe(false);
      for (const inner of descendantsOf(control)) {
        expect(startsWindowDrag(inner), inner.outerHTML).toBe(false);
      }
    }
  });

  it("leaves no dead zone: every element in the bar either drags or is (inside) a control", async () => {
    const { header } = await renderBar();

    for (const el of descendantsOf(header)) {
      const insideControl = el.closest(CONTROL_SELECTOR) !== null;
      expect(insideControl || startsWindowDrag(el), el.outerHTML).toBe(true);
    }
  });

  it("shows a non-interactive move handle — grip, 창 이동 label, move cursor, drag/maximize tooltip — ahead of the unchanged title and controls", async () => {
    const { header } = await renderBar();

    const handle = screen.getByTestId("titlebar-drag-handle");
    expect(handle.tagName).toBe("SPAN");
    expect(handle).not.toHaveAttribute("role");
    expect(handle).not.toHaveAttribute("tabindex");
    expect(handle.className).toContain("cursor-move");
    expect(handle).toHaveAttribute(
      "title",
      "상단 바를 끌어 창을 이동하고, 더블클릭하면 최대화/복원해요",
    );
    expect(handle).toContainElement(screen.getByTestId("titlebar-grip"));
    expect(handle).toHaveTextContent("창 이동");
    expect(startsWindowDrag(handle)).toBe(true);
    expect(startsWindowDrag(screen.getByText("창 이동"))).toBe(true);

    const title = screen.getByText("애니메트로닉스 제어 센터");
    const version = screen.getByRole("button", { name: "v1.1.17" });
    const manual = screen.getByRole("button", { name: "매뉴얼" });
    expect(handle.nextElementSibling).toBe(title);
    expect(title.nextElementSibling).toBe(version);
    expect(version.nextElementSibling).toBe(manual);
    // The bar stays visually neutral — the handle, not a permanent background, carries the cue.
    expect(header.className).not.toMatch(/(^|\s)bg-/);
  });

  it("localizes the handle label and tooltip in English", async () => {
    await act(async () => {
      await i18n.changeLanguage("en");
    });
    try {
      await renderBar();

      const handle = screen.getByTestId("titlebar-drag-handle");
      expect(handle).toHaveAttribute(
        "title",
        "Drag the top bar to move the window; double-click to maximize or restore",
      );
      expect(handle).toHaveTextContent("Move window");
    } finally {
      await act(async () => {
        await i18n.changeLanguage("ko");
      });
    }
  });

  it("keeps the connection dropdown from dragging the window, while the bar around it still drags", async () => {
    const { header } = await renderBar();

    fireEvent.click(screen.getByRole("button", { name: "연결 끊김" }));
    await flushIpc();
    const panel = screen.getByRole("dialog", { name: "연결 상태" });

    expect(panel).toHaveAttribute("data-tauri-drag-region", "false");
    expect(header.contains(panel)).toBe(true);
    for (const el of [panel, ...descendantsOf(panel)]) {
      expect(startsWindowDrag(el), el.outerHTML).toBe(false);
    }
    expect(startsWindowDrag(header)).toBe(true);
    expect(startsWindowDrag(screen.getByTestId("operator-status-bar"))).toBe(true);
  });
});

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

    const closeButton = screen.getByRole("button", { name: "닫기" });
    expect(closeButton.className).toContain("titlebar-close-hover");
    expect(closeButton.className).not.toContain("bg-red-500");
  });

  it("calls the Tauri close IPC when the Close button is clicked", async () => {
    renderTitleBar();
    await flushIpc();

    fireEvent.click(screen.getByRole("button", { name: "닫기" }));

    expect(close).toHaveBeenCalledTimes(1);
  });

  it("styles the Minimize button hover with --titlebar-caption-hover, not hover:bg-black/10", async () => {
    renderTitleBar();
    await flushIpc();

    const minimizeButton = screen.getByRole("button", { name: "최소화" });
    expect(minimizeButton.className).toContain("titlebar-caption-hover");
    expect(minimizeButton.className).not.toContain("bg-black/10");
  });

  it("styles the Maximize button hover with --titlebar-caption-hover, not hover:bg-black/10", async () => {
    renderTitleBar();
    await flushIpc();

    const maximizeButton = screen.getByRole("button", { name: "최대화" });
    expect(maximizeButton.className).toContain("titlebar-caption-hover");
    expect(maximizeButton.className).not.toContain("bg-black/10");
  });

  it("calls the Tauri minimize/toggleMaximize IPC when Minimize/Maximize are clicked", async () => {
    renderTitleBar();
    await flushIpc();

    fireEvent.click(screen.getByRole("button", { name: "최소화" }));
    fireEvent.click(screen.getByRole("button", { name: "최대화" }));

    expect(minimize).toHaveBeenCalledTimes(1);
    expect(toggleMaximize).toHaveBeenCalledTimes(1);
  });

  it("names the caption buttons in Korean, as type=button with a 24×24 px hit target", async () => {
    renderTitleBar();
    await flushIpc();

    for (const name of ["최소화", "최대화", "닫기"]) {
      const button = screen.getByRole("button", { name });
      expect(button).toHaveAttribute("type", "button");
      expect(button.className).toMatch(/(^|\s)h-6(\s|$)/);
      expect(button.className).toMatch(/(^|\s)w-6(\s|$)/);
    }
  });

  it("names the caption buttons in English when the language is en", async () => {
    await act(async () => {
      await i18n.changeLanguage("en");
    });
    try {
      renderTitleBar();
      await flushIpc();

      for (const name of ["Minimize", "Maximize", "Close"]) {
        expect(screen.getByRole("button", { name })).toBeInTheDocument();
      }
    } finally {
      await act(async () => {
        await i18n.changeLanguage("ko");
      });
    }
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

  it("sets its own text color on the connection panel so the offline grey of the bar around it is not inherited", async () => {
    useConnectionStore.setState(connectionInitialState);
    renderTitleBar();
    await flushIpc();

    fireEvent.click(screen.getByRole("button", { name: "연결 끊김" }));
    await flushIpc();
    const panel = screen.getByRole("dialog", { name: "연결 상태" });

    const bar = screen.getByTestId("operator-status-bar");
    expect(bar).toHaveStyle({ color: "var(--status-offline)" });
    expect(bar.contains(panel)).toBe(true);
    expect(panel.className).toContain("text-foreground");
  });

  it("shows the connection error on the status bar even while the panel is closed", async () => {
    useConnectionStore.setState({ ...connectionInitialState, error: CONNECT_ERROR, lastConnect: LAST_CONNECT });
    renderTitleBar();
    await flushIpc();

    const errorText = screen.getByTestId("connection-error");
    expect(errorText).toHaveTextContent("COM3 포트에 연결하지 못했어요.");
    expect(errorText).toHaveAttribute("title", expect.stringContaining("다른 프로그램이 이 포트를 쓰고 있어요."));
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

  it("always renders 전체 정지, even while disconnected (disabled, saying why)", async () => {
    useConnectionStore.setState(connectionInitialState);
    renderTitleBar();
    await flushIpc();

    const button = screen.getByRole("button", { name: "전체 정지" });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("title", "연결된 장치가 없어요");
  });

  /** Stop-all is armed only with a serial link and at least one device on the grid. */
  function armStopAll() {
    useConnectionStore.setState({
      ...connectionInitialState,
      status: { connected: true, port: "COM3", baudRate: 115_200, virtualMode: false },
    });
    useDeviceStore.setState({ devices: { 1: makeDevice({ id: 1 }) }, order: [1] });
  }

  it("Escape opens the stop-all confirm dialog when none is open", async () => {
    armStopAll();
    renderTitleBar();
    await flushIpc();

    fireEvent.keyDown(document, { key: "Escape" });

    expect(screen.getByRole("dialog", { name: "전체 정지 확인" })).toBeInTheDocument();
    act(() => useDeviceStore.setState({ devices: {}, order: [] }));
  });

  it("Escape does not stack a second dialog, and closes the confirm without reopening it on the same keystroke", async () => {
    armStopAll();
    renderTitleBar();
    await flushIpc();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.getAllByRole("dialog")).toHaveLength(1);

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryAllByRole("dialog")).toHaveLength(0);
    act(() => useDeviceStore.setState({ devices: {}, order: [] }));
  });
});
