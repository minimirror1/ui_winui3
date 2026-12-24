import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { connectionInitialState, useConnectionStore } from "@/stores/connectionStore";
import { useHelpStore } from "@/stores/helpStore";
import { useToastStore } from "@/stores/toastStore";
import { ConnectErrorBlock } from "./ConnectErrorBlock";
import { ConnectionSection } from "@/routes/settings/ConnectionSection";
import { ConnectionPanel } from "./ConnectionPanel";
import ko from "@/i18n/ko.json";

// Mocked at the Tauri edge (not `@/ipc/serial`) so the real `serialConnect` wrapper runs and the
// "no duplicate toast" check covers the actual IPC path.
// `vi.hoisted` instead of importing the module: UI code (tests included) may not import it.
const invokeMock = vi.hoisted(() => vi.fn<(cmd: string, args?: unknown) => Promise<unknown>>());
vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));

// jsdom has no layout: the clamp measurement is mocked (default: the hint fits in two lines).
const clampOverflowMock = vi.hoisted(() => vi.fn(() => false));
vi.mock("@/lib/useLineClampOverflow", () => ({ useLineClampOverflow: clampOverflowMock }));

vi.mock("@/shell/connectionPanelEvents", () => ({
  openConnectionPanel: vi.fn(),
  onOpenConnectionPanel: () => () => {},
}));

const DISCONNECTED = { connected: false, port: null, baudRate: null, virtualMode: false };
const CONNECTED = { connected: true, port: "COM3", baudRate: 115_200, virtualMode: false };

let connectResults: Array<() => Promise<unknown>>;

function routeIpc() {
  invokeMock.mockImplementation((cmd: string) => {
    switch (cmd) {
      case "list_serial_ports":
        return Promise.resolve(["COM3", "COM4"]);
      case "serial_status":
        return Promise.resolve(DISCONNECTED);
      case "serial_connect": {
        const next = connectResults.shift();
        return next ? next() : Promise.reject(new Error("unexpected serial_connect"));
      }
      default:
        return Promise.reject(new Error(`no backend for ${cmd}`));
    }
  });
}

const failWith = (raw: string) => () => Promise.reject(new Error(raw));

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

const callsOf = (cmd: string) => invokeMock.mock.calls.filter(([name]) => name === cmd);

async function connectFromPanel() {
  render(<ConnectionPanel />);
  await flush();
  fireEvent.click(screen.getByRole("button", { name: "연결 끊김" }));
  await flush();
  fireEvent.change(screen.getByLabelText("COM 포트"), { target: { value: "COM3" } });
  fireEvent.click(screen.getByRole("button", { name: /^연결$/ }));
  await flush();
}

describe("shell — ConnectErrorBlock (first-connect failure)", () => {
  beforeEach(() => {
    useConnectionStore.setState(connectionInitialState);
    useToastStore.setState({ toasts: [] });
    localStorage.clear();
    invokeMock.mockReset();
    connectResults = [];
    routeIpc();
  });

  it("explains an access-denied failure in Korean with both recovery buttons and no toast", async () => {
    connectResults.push(failWith("failed to open serial port COM3: Access is denied."));

    await connectFromPanel();

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("COM3 포트에 연결하지 못했습니다.");
    expect(alert).toHaveTextContent("포트 접근이 거부됐습니다.");
    expect(within(alert).getByRole("button", { name: "포트 다시 찾기" })).toBeEnabled();
    expect(within(alert).getByRole("button", { name: "다시 연결" })).toBeEnabled();
    // Raw text only behind 자세히.
    expect(alert).not.toHaveTextContent("Access is denied");
    fireEvent.click(within(alert).getByRole("button", { name: "자세히" }));
    expect(alert).toHaveTextContent("failed to open serial port COM3: Access is denied.");

    expect(useToastStore.getState().toasts).toHaveLength(0);
  });

  it.each([
    "failed to open serial port COM3: Port busy",
    "failed to open serial port COM3: Device or resource busy",
  ])("shows the busy copy for %j", async (raw) => {
    connectResults.push(failWith(raw));

    await connectFromPanel();

    expect(screen.getByRole("alert")).toHaveTextContent(
      "다른 프로그램이 이 포트를 쓰고 있습니다. 이 프로그램의 다른 실행본, 시리얼 터미널, 장치 설정 도구처럼 포트를 잡고 있는 프로그램을 닫고 다시 연결해 보십시오.",
    );
  });

  it.each([
    "failed to open serial port COM3: The system cannot find the file specified.",
    "failed to open serial port COM3: No such file or directory",
    "failed to open serial port COM3: Port not found",
  ])("shows the not-found copy for %j", async (raw) => {
    connectResults.push(failWith(raw));

    await connectFromPanel();

    expect(screen.getByRole("alert")).toHaveTextContent(
      "이 포트가 PC에 없습니다. USB 수신기가 빠졌거나 다시 꽂으면서 포트 이름이 바뀌었을 수 있습니다.",
    );
  });

  it("포트 다시 찾기 calls the list-ports IPC", async () => {
    connectResults.push(failWith("failed to open serial port COM3: No such file or directory"));
    await connectFromPanel();
    const before = callsOf("list_serial_ports").length;

    fireEvent.click(within(screen.getByRole("alert")).getByRole("button", { name: "포트 다시 찾기" }));
    await flush();

    expect(callsOf("list_serial_ports")).toHaveLength(before + 1);
  });

  it("다시 연결 retries with the same port/baud/virtual settings and a success clears the block", async () => {
    connectResults.push(failWith("failed to open serial port COM3: Access is denied."));
    await connectFromPanel();

    let resolveRetry!: (value: unknown) => void;
    connectResults.push(() => new Promise((resolve) => (resolveRetry = resolve)));
    fireEvent.click(within(screen.getByRole("alert")).getByRole("button", { name: "다시 연결" }));
    await flush();

    // The block stays while the retry is in flight, with its buttons busy.
    const retry = within(screen.getByRole("alert")).getByRole("button", { name: "다시 연결" });
    expect(retry).toBeDisabled();
    expect(retry).toHaveAttribute("aria-busy", "true");
    expect(within(screen.getByRole("alert")).getByRole("button", { name: "포트 다시 찾기" })).toBeDisabled();

    await act(async () => {
      resolveRetry(CONNECTED);
    });
    await flush();

    const connects = callsOf("serial_connect");
    expect(connects).toHaveLength(2);
    expect(connects[1][1]).toEqual(connects[0][1]);
    expect(connects[1][1]).toEqual({ request: { port: "COM3", baudRate: 115_200, virtualMode: false, linkKind: "xbee" } });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(useConnectionStore.getState().status).toEqual(CONNECTED);
    expect(JSON.parse(localStorage.getItem("acc:recentPorts") ?? "[]")).toEqual(["COM3"]);
  });

  it("a failed retry replaces the block with the new cause", async () => {
    connectResults.push(failWith("failed to open serial port COM3: Access is denied."));
    connectResults.push(failWith("failed to open serial port COM3: No such file or directory"));
    await connectFromPanel();

    fireEvent.click(within(screen.getByRole("alert")).getByRole("button", { name: "다시 연결" }));
    await flush();

    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(screen.getByRole("alert")).toHaveTextContent("USB 수신기가 빠졌거나");
    expect(useToastStore.getState().toasts).toHaveLength(0);
  });

  it("clears the error when the user picks another port", async () => {
    connectResults.push(failWith("failed to open serial port COM3: Access is denied."));
    await connectFromPanel();
    expect(screen.getByRole("alert")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("COM 포트"), { target: { value: "COM4" } });

    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows the same block in Settings → Connection, and a port change there clears it", async () => {
    connectResults.push(failWith("failed to open serial port COM3: Access is denied."));
    await useConnectionStore.getState().connect("COM3", 115_200, false, "xbee");

    render(<ConnectionSection />);
    await flush();

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("COM3 포트에 연결하지 못했습니다.");
    expect(within(alert).getByRole("button", { name: "다시 연결" })).toBeInTheDocument();
    expect(useToastStore.getState().toasts).toHaveLength(0);

    fireEvent.change(screen.getByLabelText("COM 포트"), { target: { value: "COM4" } });
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("ConnectErrorBlock — 오류 해결 보기 (T-16)", () => {
  beforeEach(() => {
    useHelpStore.setState({ topicId: null, anchor: null, requestId: 0 });
  });

  it.each([
    [{ key: "BackendError_PortBusy", kind: "portBusy", operation: "connect" }, "시리얼-포트-사용-중"],
    [{ key: "BackendError_Timeout", kind: "timeout", operation: "connect" }, "시리얼-포트-열기-실패"],
    [{ key: "BackendError_Unknown", kind: "unknown", operation: "disconnect" }, "시리얼-연결-끊김"],
  ] as const)("%o opens %s", (error, anchor) => {
    useConnectionStore.setState({
      ...connectionInitialState,
      error: { ...error, params: { port: "COM3" }, detail: "raw" },
    });
    render(<ConnectErrorBlock />);

    fireEvent.click(within(screen.getByRole("alert")).getByRole("button", { name: "오류 해결 보기" }));

    expect(useHelpStore.getState()).toMatchObject({ topicId: "troubleshooting", anchor });
  });
});

// t19-c20b: real Rust connect strings (`ipc/backendErrors.test.ts` SERIAL_TABLE) → the kind's hint + its manual item.
describe("ConnectErrorBlock — per serial-open kind: hint and troubleshooting item (t19-c20b)", () => {
  beforeEach(() => {
    useConnectionStore.setState(connectionInitialState);
    useHelpStore.setState({ topicId: null, anchor: null, requestId: 0 });
    useToastStore.setState({ toasts: [] });
    localStorage.clear();
    invokeMock.mockReset();
    connectResults = [];
    routeIpc();
  });

  it.each([
    ["failed to open serial port COM3: The process cannot access the file because it is being used by another process.", "ConnectError_Hint_PortBusy", "시리얼-포트-사용-중"],
    ["failed to open serial port COM3: Access is denied.", "ConnectError_Hint_AccessDenied", "시리얼-포트-사용-중"],
    ["failed to open serial port COM3: 액세스가 거부되었습니다.", "ConnectError_Hint_AccessDenied", "시리얼-포트-사용-중"],
    ["failed to open serial port COM3: 系统找不到指定的文件。", "ConnectError_Hint_PortNotFound", "시리얼-포트-없음"],
    ["failed to open serial port COM3: The system cannot find the file specified.", "ConnectError_Hint_PortNotFound", "시리얼-포트-없음"],
    ["failed to open serial port COM3: A device attached to the system is not functioning.", "ConnectError_Hint_PortOpenFailed", "시리얼-포트-열기-실패"],
    ["failed to open serial port COM3: The semaphore timeout period has expired.", "ConnectError_Hint_PortOpenFailed", "시리얼-포트-열기-실패"],
  ] as const)("%j → %s, %s", async (raw, key, anchor) => {
    connectResults.push(failWith(raw));
    await connectFromPanel();

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(ko[key]);
    fireEvent.click(within(alert).getByRole("button", { name: "오류 해결 보기" }));
    expect(useHelpStore.getState()).toMatchObject({ topicId: "troubleshooting", anchor });
  });
});

// t19-c21b: the hint is clamped to two lines with a 전체 보기/접기 toggle; the link and actions stay reachable.
describe("ConnectErrorBlock — clamped hint (t19-c21b)", () => {
  const raw = "failed to open serial port COM3: Access is denied.";
  beforeEach(() => {
    useConnectionStore.setState(connectionInitialState);
    useHelpStore.setState({ topicId: null, anchor: null, requestId: 0 });
    useToastStore.setState({ toasts: [] });
    invokeMock.mockReset();
    connectResults = [];
    routeIpc();
  });

  it("no toggle while the hint fits", async () => {
    clampOverflowMock.mockReturnValue(false);
    connectResults.push(failWith(raw));
    await connectFromPanel();

    const alert = screen.getByRole("alert");
    expect(within(alert).queryByRole("button", { name: "전체 보기" })).toBeNull();
    expect(alert.querySelector(".line-clamp-2")).toHaveTextContent(ko.ConnectError_Hint_AccessDenied);
  });

  it("an overflowing hint gets an aria-expanded toggle; the full text is always in the DOM", async () => {
    clampOverflowMock.mockReturnValue(true);
    connectResults.push(failWith(raw));
    await connectFromPanel();

    const alert = screen.getByRole("alert");
    const hint = within(alert).getByText(ko.ConnectError_Hint_AccessDenied);
    expect(hint).toHaveClass("line-clamp-2");
    const more = within(alert).getByRole("button", { name: "전체 보기" });
    expect(more).toHaveAttribute("aria-expanded", "false");
    expect(more).toHaveAttribute("aria-controls", hint.id);

    fireEvent.click(more);
    const less = within(alert).getByRole("button", { name: "접기" });
    expect(less).toHaveAttribute("aria-expanded", "true");
    expect(hint).not.toHaveClass("line-clamp-2");
    expect(hint).toHaveTextContent(ko.ConnectError_Hint_AccessDenied);

    fireEvent.click(less);
    expect(within(alert).getByRole("button", { name: "전체 보기" })).toHaveAttribute("aria-expanded", "false");
    expect(hint).toHaveClass("line-clamp-2");
    clampOverflowMock.mockReturnValue(false);
  });

  it("a different error starts collapsed; unrelated re-renders keep it expanded", async () => {
    clampOverflowMock.mockReturnValue(true);
    connectResults.push(failWith(raw));
    await connectFromPanel();

    fireEvent.click(within(screen.getByRole("alert")).getByRole("button", { name: "전체 보기" }));
    const expandedToggle = () => within(screen.getByRole("alert")).getByRole("button", { name: /^(전체 보기|접기)$/ });
    expect(expandedToggle()).toHaveAttribute("aria-expanded", "true");

    // Unrelated store change (busy flag) and an equal-but-new error object: still expanded.
    act(() => useConnectionStore.setState({ connecting: true }));
    act(() => useConnectionStore.setState({ connecting: false }));
    act(() => useConnectionStore.setState((state) => ({ error: state.error && { ...state.error } })));
    expect(expandedToggle()).toHaveAttribute("aria-expanded", "true");

    // Same kind, different raw detail → a new error: collapsed again.
    act(() =>
      useConnectionStore.setState((state) => ({
        error: state.error && { ...state.error, detail: `${state.error.detail} (again)` },
      })),
    );
    expect(expandedToggle()).toHaveAttribute("aria-expanded", "false");
    expect(within(screen.getByRole("alert")).getByText(ko.ConnectError_Hint_AccessDenied)).toHaveClass("line-clamp-2");
    clampOverflowMock.mockReturnValue(false);
  });

  it("the troubleshooting link sits outside the clamped hint, after the toggle", async () => {
    clampOverflowMock.mockReturnValue(true);
    connectResults.push(failWith(raw));
    await connectFromPanel();

    const alert = screen.getByRole("alert");
    const hint = within(alert).getByText(ko.ConnectError_Hint_AccessDenied);
    const link = within(alert).getByRole("button", { name: "오류 해결 보기" });
    expect(hint.contains(link)).toBe(false);
    const more = within(alert).getByRole("button", { name: "전체 보기" });
    expect(more.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(link);
    expect(useHelpStore.getState()).toMatchObject({ topicId: "troubleshooting", anchor: "시리얼-포트-사용-중" });
    clampOverflowMock.mockReturnValue(false);
  });

  it("both recovery actions share one non-wrapping row", async () => {
    connectResults.push(failWith(raw));
    await connectFromPanel();

    const alert = screen.getByRole("alert");
    const refresh = within(alert).getByRole("button", { name: ko.ConnectError_RefreshPorts });
    const retry = within(alert).getByRole("button", { name: ko.ConnectError_Retry });
    expect(refresh.parentElement).toBe(retry.parentElement);
    expect(refresh.parentElement).toHaveClass("flex-nowrap");
  });
});
