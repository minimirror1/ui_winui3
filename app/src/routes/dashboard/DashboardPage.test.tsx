import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import DashboardRoute from "./DashboardPage";
import { DEVICE_SCAN_LOG_EVENT } from "@/ipc/events";
import { connectionInitialState, useConnectionStore } from "@/stores/connectionStore";
import { useDeviceStore } from "@/stores/deviceStore";
import { useHelpStore } from "@/stores/helpStore";
import { missingDevicesInitialState, useMissingDevicesStore } from "@/stores/missingDevicesStore";
import { savedDevicesInitialState, useSavedDevicesStore } from "@/stores/savedDevicesStore";
import { getTopicForScreen } from "@/manual";
import { makeDevice } from "@/test/fixtures";

type ListenCallback = (event: { payload: unknown }) => void;

const listenCallbacks: Record<string, ListenCallback> = {};
const unlisten = vi.fn();

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn((event: string, callback: ListenCallback) => {
    listenCallbacks[event] = callback;
    return Promise.resolve(unlisten);
  }),
}));

/**
 * Flushes the rejected `getAppSettings`/`device_scan` IPC calls (no Tauri backend in tests) and
 * the resolved (mocked) `listen` calls. A macrotask flush drains the whole microtask queue first,
 * however deep the awaited chain — see `shell/useLastPortAutoConnect.test.tsx`'s `flushMicrotasks`.
 */
async function flushIpc() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

describe("DashboardPage", () => {
  beforeEach(() => {
    for (const key of Object.keys(listenCallbacks)) {
      delete listenCallbacks[key];
    }
    unlisten.mockClear();
    useConnectionStore.setState(connectionInitialState);
    useDeviceStore.setState({
      devices: {},
      order: [],
      lastSeenAt: {},
      isScanning: false,
      scanProgress: null,
      scanLog: [],
      lastScan: null,
    });
    useSavedDevicesStore.setState(savedDevicesInitialState);
    useMissingDevicesStore.setState(missingDevicesInitialState);
  });

  afterEach(() => {
    useHelpStore.getState().close();
  });

  it("opens the scan dialog from '장치 검색' and seeds its start/end id inputs to 1 and 10 when settings are unavailable", async () => {
    render(
      <MemoryRouter>
        <DashboardRoute />
      </MemoryRouter>,
    );
    await flushIpc();

    fireEvent.click(screen.getByRole("button", { name: "장치 검색" }));

    expect(screen.getByLabelText("시작 ID")).toHaveValue(1);
    expect(screen.getByLabelText("종료 ID")).toHaveValue(10);
  });

  it("opens the scan dialog straight away when sent here with { openScan: true } (the connect toast's 장치 찾기)", async () => {
    render(
      <MemoryRouter initialEntries={[{ pathname: "/dashboard", state: { openScan: true } }]}>
        <DashboardRoute />
      </MemoryRouter>,
    );
    await flushIpc();

    expect(screen.getByLabelText("시작 ID")).toBeInTheDocument();
  });

  it("shows the not-connected empty state with a connect CTA when disconnected and no devices", async () => {
    render(
      <MemoryRouter>
        <DashboardRoute />
      </MemoryRouter>,
    );
    await flushIpc();

    expect(screen.getByText("연결 후 장치를 검색하세요")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "연결" })).toBeInTheDocument();
    expect(screen.queryByText("검색 범위를 지정해 장치를 찾으세요")).not.toBeInTheDocument();
  });

  it("shows the scan CTA copy when connected with zero devices", async () => {
    useConnectionStore.setState({ status: { ...connectionInitialState.status, connected: true } });

    render(
      <MemoryRouter>
        <DashboardRoute />
      </MemoryRouter>,
    );
    await flushIpc();

    expect(screen.getByText("검색 범위를 지정해 장치를 찾으세요")).toBeInTheDocument();
    expect(screen.queryByText("연결 후 장치를 검색하세요")).not.toBeInTheDocument();
  });

  it("shows scan-progress skeleton cards and no empty-state copy while scanning", async () => {
    useConnectionStore.setState({ status: { ...connectionInitialState.status, connected: true } });
    useDeviceStore.setState({ isScanning: true, scanProgress: { scanned: 0, total: 3, progress: 0 } });

    render(
      <MemoryRouter>
        <DashboardRoute />
      </MemoryRouter>,
    );
    await flushIpc();

    expect(screen.getAllByTestId("device-card-skeleton")).toHaveLength(3);
    expect(screen.queryByText("검색 범위를 지정해 장치를 찾으세요")).not.toBeInTheDocument();
    expect(screen.queryByText("연결 후 장치를 검색하세요")).not.toBeInTheDocument();
  });

  it("opens the dialog and starts a scan from '검색 시작' without throwing when device_scan rejects", async () => {
    useConnectionStore.setState({ status: { ...connectionInitialState.status, connected: true } });

    render(
      <MemoryRouter>
        <DashboardRoute />
      </MemoryRouter>,
    );
    await flushIpc();

    fireEvent.click(screen.getByRole("button", { name: "장치 검색" }));
    fireEvent.click(screen.getByRole("button", { name: "검색 시작" }));
    await flushIpc();

    expect(useDeviceStore.getState().isScanning).toBe(false);
  });

  it("appends a device://scan-log event onto the store", async () => {
    render(
      <MemoryRouter>
        <DashboardRoute />
      </MemoryRouter>,
    );
    await flushIpc();

    expect(listenCallbacks[DEVICE_SCAN_LOG_EVENT]).toBeDefined();
    act(() => {
      listenCallbacks[DEVICE_SCAN_LOG_EVENT]?.({
        payload: { id: 3, phase: "found", message: "Device 3", elapsedMs: 42 },
      });
    });

    expect(useDeviceStore.getState().scanLog).toHaveLength(1);
    expect(useDeviceStore.getState().scanLog[0]).toMatchObject({
      id: 3,
      phase: "found",
      message: "Device 3",
      elapsedMs: 42,
    });
  });

  it("renders a missing-device placeholder card and the source summary when a saved device is not on the grid", async () => {
    useSavedDevicesStore.setState({
      loaded: true,
      list: {
        version: 1,
        savedAt: "2026-10-09T03:12:45Z",
        devices: [{ id: 9, name: "Left Arm", note: null }],
      },
    });

    render(
      <MemoryRouter>
        <DashboardRoute />
      </MemoryRouter>,
    );
    await flushIpc();

    expect(screen.getByTestId("missing-device-card")).toHaveTextContent("Left Arm");
    expect(screen.getByText(/저장 1 · 검색 0 · 일치 0 · 누락 1 · 추가 0/)).toBeInTheDocument();
  });

  it("hides the source summary when every saved device was found", async () => {
    useDeviceStore.setState({
      devices: {
        9: makeDevice({
          id: 9,
          name: "Left Arm",
          statusMessage: "Ready",
          motionState: "Stopped",
          cardStatus: "Ready",
          powerStatus: "ON",
          motorCount: 4,
          addressHex: "0x0013A20012345678",
          motionDataCount: 5,
        }),
      },
      order: [9],
    });
    useSavedDevicesStore.setState({
      loaded: true,
      list: {
        version: 1,
        savedAt: "2026-10-09T03:12:45Z",
        devices: [{ id: 9, name: "Left Arm", note: null }],
      },
    });

    render(
      <MemoryRouter>
        <DashboardRoute />
      </MemoryRouter>,
    );
    await flushIpc();

    expect(screen.queryByText(/저장 1 · 검색/)).not.toBeInTheDocument();
  });

  it("shows the missing-devices banner when a saved device is not on the grid", async () => {
    useSavedDevicesStore.setState({
      loaded: true,
      list: {
        version: 1,
        savedAt: "2026-10-09T03:12:45Z",
        devices: [{ id: 9, name: "Left Arm", note: null }],
      },
    });

    render(
      <MemoryRouter>
        <DashboardRoute />
      </MemoryRouter>,
    );
    await flushIpc();

    expect(screen.getByRole("status")).toHaveTextContent("저장된 장치 1대가 검색되지 않았습니다");
  });

  it("⋯ menu opens the saved list editor", async () => {
    render(
      <MemoryRouter>
        <DashboardRoute />
      </MemoryRouter>,
    );
    await flushIpc();

    fireEvent.click(screen.getByRole("button", { name: "목록 관리" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "저장 목록 편집" }));

    expect(screen.getByText("저장 장치 목록 편집")).toBeInTheDocument();
  });

  it("⋯ menu's save-from-scan is disabled with no devices", async () => {
    render(
      <MemoryRouter>
        <DashboardRoute />
      </MemoryRouter>,
    );
    await flushIpc();

    fireEvent.click(screen.getByRole("button", { name: "목록 관리" }));

    expect(screen.getByRole("menuitem", { name: "검색 결과를 저장 목록으로 저장" })).toBeDisabled();
  });

  it("shows the summary strip once there are rows, and hides it on the empty grid", async () => {
    useDeviceStore.setState({
      devices: {
        9: makeDevice({
          id: 9,
          name: "Left Arm",
          statusMessage: "Playing",
          motionState: "Playing",
          cardStatus: "Playing",
          powerStatus: "ON",
          motorCount: 4,
          addressHex: "0x0013A20012345678",
          motionDataCount: 5,
        }),
      },
      order: [9],
    });

    const { rerender } = render(
      <MemoryRouter>
        <DashboardRoute />
      </MemoryRouter>,
    );
    await flushIpc();

    expect(screen.getByText("재생 1")).toBeInTheDocument();

    useDeviceStore.setState({ devices: {}, order: [] });
    rerender(
      <MemoryRouter>
        <DashboardRoute />
      </MemoryRouter>,
    );
    await flushIpc();

    expect(screen.queryByText(/^재생 /)).not.toBeInTheDocument();
  });

  it("shows the loadError notice with an edit button when the saved list failed to load", async () => {
    useSavedDevicesStore.setState({
      loaded: true,
      loadError: "저장 장치 목록 파일이 손상되었습니다: bad json",
    });

    render(
      <MemoryRouter>
        <DashboardRoute />
      </MemoryRouter>,
    );
    await flushIpc();

    expect(screen.getByText(/저장 목록을 읽을 수 없습니다/)).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "저장 목록 편집" }).length).toBeGreaterThan(0);
  });

  it("renders a 도움말 button that opens help for the dashboard", async () => {
    render(
      <MemoryRouter>
        <DashboardRoute />
      </MemoryRouter>,
    );
    await flushIpc();

    fireEvent.click(screen.getByRole("button", { name: "도움말" }));

    expect(useHelpStore.getState().topicId).toBe(getTopicForScreen("ko", "dashboard")?.id);
  });
});
