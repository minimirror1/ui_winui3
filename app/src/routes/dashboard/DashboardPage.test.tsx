import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, fireEvent, within } from "@testing-library/react";
import { Link, MemoryRouter, Route, Routes } from "react-router";
import DashboardRoute from "./DashboardPage";
import { DEVICE_SCAN_LOG_EVENT } from "@/ipc/events";
import { connectionInitialState, useConnectionStore } from "@/stores/connectionStore";
import { useDashboardLockStore } from "@/stores/dashboardLockStore";
import { useDeviceStore } from "@/stores/deviceStore";
import { useHelpStore } from "@/stores/helpStore";
import { missingDevicesInitialState, useMissingDevicesStore } from "@/stores/missingDevicesStore";
import { savedDevicesInitialState, useSavedDevicesStore } from "@/stores/savedDevicesStore";
import { getTopicForScreen } from "@/manual";
import { resetAnnouncer, useAnnouncerStore } from "@/shell/announcer";
import { makeDevice } from "@/test/fixtures";
import type { SavedDeviceListDto } from "@/ipc/SavedDeviceListDto";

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
/** A control in the header row — the load-error notice can carry its own 저장 목록 편집 button. */
function headerButton(name: string) {
  return within(screen.getByRole("heading", { level: 1 }).parentElement!).getByRole("button", { name });
}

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
    expect(screen.getByLabelText("끝 ID")).toHaveValue(10);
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

  it("disconnected with no devices: explains why, 연결하기 goes to setup/connection, 도움말 보기 opens serial-connection help", async () => {
    render(
      <MemoryRouter initialEntries={["/dashboard"]}>
        <Routes>
          <Route path="/dashboard" element={<DashboardRoute />} />
          <Route path="/setup/connection" element={<div>connection page</div>} />
        </Routes>
      </MemoryRouter>,
    );
    await flushIpc();

    expect(
      screen.getByRole("heading", { level: 2, name: "아직 USB 수신기에 연결하지 않았습니다" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "장치 찾기" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "도움말 보기" }));
    expect(useHelpStore.getState().topicId).toBe(getTopicForScreen("ko", "setup/connection")?.id);
    expect(useHelpStore.getState().topicId).toBe("serial-connection");

    fireEvent.click(screen.getByRole("button", { name: "연결하기" }));
    expect(screen.getByText("connection page")).toBeInTheDocument();
  });

  it("connected with zero devices: shows 장치 찾기 with tips, and clicking it opens the scan dialog", async () => {
    useConnectionStore.setState({ status: { ...connectionInitialState.status, connected: true } });

    render(
      <MemoryRouter>
        <DashboardRoute />
      </MemoryRouter>,
    );
    await flushIpc();

    expect(
      screen.getByRole("heading", { level: 2, name: "연결됐습니다. 이제 장치를 찾아보시겠습니까?" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/1~254/)).toBeInTheDocument();
    expect(screen.queryByText("아직 USB 수신기에 연결하지 않았습니다")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("시작 ID")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "장치 찾기" }));

    expect(screen.getByLabelText("시작 ID")).toBeInTheDocument();
  });

  it("shows no empty state once there are devices", async () => {
    useConnectionStore.setState({ status: { ...connectionInitialState.status, connected: true } });
    useDeviceStore.setState({ devices: { 9: makeDevice({ id: 9, name: "Left Arm" }) }, order: [9] });

    render(
      <MemoryRouter>
        <DashboardRoute />
      </MemoryRouter>,
    );
    await flushIpc();

    expect(screen.queryByRole("heading", { level: 2 })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "장치 찾기" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "연결하기" })).not.toBeInTheDocument();
  });

  it("while scanning with nothing found yet: skeletons + calm progress state, no 장치 찾기 / 연결하기", async () => {
    useConnectionStore.setState({ status: { ...connectionInitialState.status, connected: true } });
    useDeviceStore.setState({ isScanning: true, scanProgress: { scanned: 1, total: 3, progress: 33 } });

    render(
      <MemoryRouter>
        <DashboardRoute />
      </MemoryRouter>,
    );
    await flushIpc();

    expect(screen.getAllByTestId("device-card-skeleton")).toHaveLength(3);
    expect(screen.getByRole("heading", { level: 2, name: "장치를 찾는 중입니다… 1/3" })).toBeInTheDocument();
    // The toolbar scan button carries the busy state too (t19-c16b).
    const scanButton = screen.getByRole("button", { name: "장치 검색" });
    expect(scanButton).toBeDisabled();
    expect(scanButton).toHaveAttribute("aria-busy", "true");
    expect(screen.queryByRole("button", { name: "장치 찾기" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "연결하기" })).not.toBeInTheDocument();
  });

  it("does not show the scanning progress state once a device has been found", async () => {
    useConnectionStore.setState({ status: { ...connectionInitialState.status, connected: true } });
    useDeviceStore.setState({
      isScanning: true,
      scanProgress: { scanned: 2, total: 3, progress: 66 },
      devices: { 9: makeDevice({ id: 9, name: "Left Arm" }) },
      order: [9],
    });

    render(
      <MemoryRouter>
        <DashboardRoute />
      </MemoryRouter>,
    );
    await flushIpc();

    expect(screen.queryByText(/장치를 찾는 중입니다/)).not.toBeInTheDocument();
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
    const line = screen.getByText("저장된 장치 1대 중 0대가 응답했습니다");
    expect(line).toHaveAttribute("title", "저장 1 · 검색 0 · 일치 0 · 누락 1 · 추가 0");
    expect(screen.queryByText(/저장 1 · 검색 0/)).not.toBeInTheDocument();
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
    expect(screen.queryByText(/응답했습니다/)).not.toBeInTheDocument();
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

  describe("saved devices while a scan is running (scan-miss)", () => {
    const savedId1 = {
      loaded: true,
      list: {
        version: 1,
        savedAt: "2026-10-09T03:12:45Z",
        devices: [{ id: 1, name: "Front Door", note: null }],
      },
    };

    function renderDashboard() {
      render(
        <MemoryRouter>
          <DashboardRoute />
        </MemoryRouter>,
      );
    }

    it("does not call a saved device missing before the scan reached a verdict", async () => {
      useConnectionStore.setState({ status: { ...connectionInitialState.status, connected: true } });
      useSavedDevicesStore.setState(savedId1);
      useDeviceStore.setState({ isScanning: true, scanProgress: { scanned: 0, total: 10, progress: 0 } });

      renderDashboard();
      await flushIpc();

      expect(screen.queryByText(/검색되지 않았습니다/)).not.toBeInTheDocument();
      expect(screen.queryByTestId("missing-device-card")).not.toBeInTheDocument();
      expect(screen.queryByText(/응답 없음/)).not.toBeInTheDocument();
      expect(screen.queryByText(/응답했습니다/)).not.toBeInTheDocument();
      expect(screen.getByRole("progressbar")).toBeInTheDocument();
      expect(screen.getByRole("heading", { level: 2, name: "장치를 찾는 중입니다… 0/10" })).toBeInTheDocument();
      expect(screen.getAllByTestId("device-card-skeleton")).toHaveLength(10);
    });

    it("shows the banner and placeholder once the scan finished without the saved device", async () => {
      useConnectionStore.setState({ status: { ...connectionInitialState.status, connected: true } });
      useSavedDevicesStore.setState(savedId1);
      useDeviceStore.setState({ isScanning: true, scanProgress: { scanned: 0, total: 10, progress: 0 } });

      renderDashboard();
      await flushIpc();
      act(() => useDeviceStore.setState({ isScanning: false, scanProgress: null }));

      expect(screen.getByText(/저장된 장치 1대가 검색되지 않았습니다/)).toBeInTheDocument();
      expect(screen.getByTestId("missing-device-card")).toHaveTextContent("Front Door");
    });

    it("shows a normal device card and no banner once the scan found the saved device", async () => {
      useConnectionStore.setState({ status: { ...connectionInitialState.status, connected: true } });
      useSavedDevicesStore.setState(savedId1);
      useDeviceStore.setState({ isScanning: true, scanProgress: { scanned: 0, total: 10, progress: 0 } });

      renderDashboard();
      await flushIpc();
      act(() =>
        useDeviceStore.setState({
          isScanning: false,
          scanProgress: null,
          devices: { 1: makeDevice({ id: 1, name: "Front Door" }) },
          order: [1],
        }),
      );

      expect(screen.queryByText(/검색되지 않았습니다/)).not.toBeInTheDocument();
      expect(screen.queryByTestId("missing-device-card")).not.toBeInTheDocument();
      expect(screen.getByText("Front Door")).toBeInTheDocument();
    });

    it("keeps an already-found device's card on screen during a rescan", async () => {
      useConnectionStore.setState({ status: { ...connectionInitialState.status, connected: true } });
      useSavedDevicesStore.setState({
        ...savedId1,
        list: {
          ...savedId1.list,
          devices: [...savedId1.list.devices, { id: 2, name: "Back Door", note: null }],
        },
      });
      useDeviceStore.setState({
        isScanning: true,
        scanProgress: { scanned: 0, total: 10, progress: 0 },
        devices: { 1: makeDevice({ id: 1, name: "Front Door" }) },
        order: [1],
      });

      renderDashboard();
      await flushIpc();

      expect(screen.getByText("Front Door")).toBeInTheDocument();
      expect(screen.queryByTestId("missing-device-card")).not.toBeInTheDocument();
      expect(screen.queryByText(/검색되지 않았습니다/)).not.toBeInTheDocument();
      expect(screen.queryByText("Back Door")).not.toBeInTheDocument();
    });
  });

  it("shows 저장 목록 편집 and 검색 결과를 저장 목록으로 저장 as header buttons, with no ⋯ 목록 관리 menu", async () => {
    render(
      <MemoryRouter>
        <DashboardRoute />
      </MemoryRouter>,
    );
    await flushIpc();

    const header = screen.getByRole("heading", { level: 1 }).parentElement!;
    const scan = screen.getByRole("button", { name: "장치 검색" });
    const saveFromScan = headerButton("검색 결과를 저장 목록으로 저장");
    const edit = headerButton("저장 목록 편집");
    expect(header).toContainElement(saveFromScan);
    expect(header).toContainElement(edit);
    expect(scan.compareDocumentPosition(saveFromScan) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(saveFromScan.compareDocumentPosition(edit) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(saveFromScan).toHaveClass("whitespace-nowrap");
    expect(edit).toHaveClass("whitespace-nowrap");
    expect(screen.queryByRole("button", { name: "목록 관리" })).not.toBeInTheDocument();
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("저장 목록 편집 opens the saved list editor", async () => {
    render(
      <MemoryRouter>
        <DashboardRoute />
      </MemoryRouter>,
    );
    await flushIpc();

    fireEvent.click(headerButton("저장 목록 편집"));

    expect(screen.getByText("저장 장치 목록 편집")).toBeInTheDocument();
  });

  it.each([
    ["Esc", () => fireEvent.keyDown(document, { key: "Escape" })],
    ["닫기", () => fireEvent.click(screen.getByRole("button", { name: "닫기" }))],
  ])("저장 목록 편집 → %s returns focus to the 저장 목록 편집 button (q10-c9-C)", async (_name, closeEditor) => {
    render(
      <MemoryRouter>
        <DashboardRoute />
      </MemoryRouter>,
    );
    await flushIpc();

    const trigger = headerButton("저장 목록 편집");
    // A real click focuses the button before the dialog opens; jsdom's synthetic click does not.
    trigger.focus();
    fireEvent.click(trigger);
    const editor = screen.getByRole("dialog");
    expect(editor).toContainElement(document.activeElement as HTMLElement);

    closeEditor();

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it("does not dim the device grid while scanning; marks it aria-busy instead (q10-c9-C)", async () => {
    useConnectionStore.setState({ status: { ...connectionInitialState.status, connected: true } });
    useDeviceStore.setState({
      devices: { 1: makeDevice({ id: 1 }) },
      order: [1],
      isScanning: true,
      scanProgress: { scanned: 1, total: 3, progress: 33 },
    });

    render(
      <MemoryRouter>
        <DashboardRoute />
      </MemoryRouter>,
    );
    await flushIpc();

    const grid = screen.getAllByTestId("device-card-skeleton")[0].parentElement!;
    expect(grid).toHaveAttribute("aria-busy", "true");
    expect(grid.className).not.toMatch(/opacity/);

    act(() => useDeviceStore.setState({ isScanning: false, scanProgress: null }));
    expect(grid).not.toHaveAttribute("aria-busy");
  });

  it("검색 결과를 저장 목록으로 저장 is disabled with no devices and while scanning, enabled otherwise", async () => {
    const saveFromScan = vi.fn().mockResolvedValue(undefined);
    useSavedDevicesStore.setState({ saveFromScan });
    render(
      <MemoryRouter>
        <DashboardRoute />
      </MemoryRouter>,
    );
    await flushIpc();

    const button = headerButton("검색 결과를 저장 목록으로 저장");
    expect(button).toBeDisabled();

    act(() => useDeviceStore.setState({ devices: { 1: makeDevice({ id: 1 }) }, order: [1] }));
    expect(button).toBeEnabled();
    fireEvent.click(button);
    expect(saveFromScan).toHaveBeenCalledWith([expect.objectContaining({ id: 1 })]);

    act(() => useSavedDevicesStore.setState({ saving: true }));
    expect(button).toBeDisabled();
    act(() => useSavedDevicesStore.setState({ saving: false }));
    expect(button).toBeEnabled();

    act(() => useDeviceStore.setState({ isScanning: true, scanProgress: { scanned: 0, total: 3, progress: 0 } }));
    expect(button).toBeDisabled();
  });

  describe("저장 목록 편집 emphasis", () => {
    async function renderLoaded(list: SavedDeviceListDto | null) {
      useSavedDevicesStore.setState({ loaded: true, list });
      render(
        <MemoryRouter>
          <DashboardRoute />
        </MemoryRouter>,
      );
      await flushIpc();
      return headerButton("저장 목록 편집");
    }

    function savedList(names: string[]): SavedDeviceListDto {
      return {
        version: 1,
        savedAt: "2026-10-09T03:12:45Z",
        devices: names.map((name, index) => ({ id: index + 1, name, note: null })),
      };
    }

    it("emphasizes the button and asks for a saved list when there is none", async () => {
      const edit = await renderLoaded(null);

      expect(edit).toHaveAttribute("data-attention", "true");
      const cue = screen.getByTestId("saved-list-attention");
      expect(cue).toHaveTextContent("저장 목록이 없습니다. 장치를 검색한 뒤 저장 목록을 만들어 주십시오.");
      expect(edit).toHaveAttribute("aria-describedby", cue.id);
    });

    it("treats an empty saved list like a missing one", async () => {
      await renderLoaded(savedList([]));

      expect(screen.getByTestId("saved-list-attention")).toHaveTextContent("저장 목록이 없습니다");
    });

    it.each([["Device 1"], ["장치 1"], ["Front Door"], ["Bear_01"], ["Bear_01_Hall_B"], ["Bear__Hall"]])(
      "emphasizes the button when a saved name (%s) breaks the 오브제이름_넘버_구분문자 rule",
      async (badName) => {
        const edit = await renderLoaded(savedList(["Bear_01_Hall", badName]));

        expect(edit).toHaveAttribute("data-attention", "true");
        expect(screen.getByTestId("saved-list-attention")).toHaveTextContent(
          "장치 이름을 오브제이름_넘버_구분문자 형식으로 정리해 주십시오.",
        );
      },
    );

    it("stays calm when every saved name follows the three-part rule", async () => {
      const edit = await renderLoaded(savedList(["Bear_01_Hall", "Deer 2_02_Main Gate"]));

      expect(edit).not.toHaveAttribute("data-attention");
      expect(edit).not.toHaveAttribute("aria-describedby");
      expect(screen.queryByTestId("saved-list-attention")).not.toBeInTheDocument();
    });

    it("shows no emphasis before the saved list has loaded or when it failed to load", async () => {
      useSavedDevicesStore.setState({ load: vi.fn().mockResolvedValue(undefined) });
      const { unmount } = render(
        <MemoryRouter>
          <DashboardRoute />
        </MemoryRouter>,
      );
      await flushIpc();
      expect(screen.queryByTestId("saved-list-attention")).not.toBeInTheDocument();
      unmount();

      useSavedDevicesStore.setState({ loaded: true, list: null, loadError: "[savedDevices.corrupt] bad" });
      render(
        <MemoryRouter>
          <DashboardRoute />
        </MemoryRouter>,
      );
      await flushIpc();
      expect(screen.queryByTestId("saved-list-attention")).not.toBeInTheDocument();
      for (const button of screen.getAllByRole("button", { name: "저장 목록 편집" })) {
        expect(button).not.toHaveAttribute("data-attention");
      }
    });

    it("drops the emphasis once the list is fixed", async () => {
      const edit = await renderLoaded(savedList(["Device 1"]));
      expect(edit).toHaveAttribute("data-attention", "true");

      act(() => useSavedDevicesStore.setState({ list: savedList(["Bear_01_Hall"]) }));

      expect(edit).not.toHaveAttribute("data-attention");
      expect(screen.queryByTestId("saved-list-attention")).not.toBeInTheDocument();
    });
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
      loadError: "[savedDevices.corrupt] The saved device list file is corrupt: bad json",
    });

    render(
      <MemoryRouter>
        <DashboardRoute />
      </MemoryRouter>,
    );
    await flushIpc();

    expect(
      screen.getByText(
        "저장 목록을 읽을 수 없습니다: 저장 장치 목록 파일이 손상됐습니다. 목록을 다시 편집해 저장해 주십시오.",
      ),
    ).toBeInTheDocument();
    // The raw backend text stays one click away, not in the sentence.
    expect(screen.queryByText(/bad json/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "자세히" }));
    expect(
      screen.getByText("[savedDevices.corrupt] The saved device list file is corrupt: bad json"),
    ).toBeInTheDocument();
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

  it("the unlock toggle is the last header control, after 저장 목록 편집, also on the empty disconnected screen", async () => {
    render(
      <MemoryRouter>
        <DashboardRoute />
      </MemoryRouter>,
    );
    await flushIpc();

    const toggle = screen.getByRole("button", { name: "카드 조작 잠금 해제" });
    const more = headerButton("저장 목록 편집");
    const header = toggle.parentElement!;
    expect(header).toContainElement(screen.getByRole("heading", { level: 1 }));
    expect(header.lastElementChild).toBe(toggle);
    expect(more.compareDocumentPosition(toggle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(toggle).toBeEnabled();
  });

  it("leaving the dashboard relocks the cards at once and says so", async () => {
    resetAnnouncer();
    render(
      <MemoryRouter initialEntries={["/dashboard"]}>
        <Link to="/setup/connection">leave</Link>
        <Routes>
          <Route path="/dashboard" element={<DashboardRoute />} />
          <Route path="/setup/connection" element={<div>connection page</div>} />
        </Routes>
      </MemoryRouter>,
    );
    await flushIpc();
    fireEvent.click(screen.getByRole("button", { name: "카드 조작 잠금 해제" }));
    expect(useDashboardLockStore.getState().locked).toBe(false);

    fireEvent.click(screen.getByText("leave"));

    expect(screen.getByText("connection page")).toBeInTheDocument();
    expect(useDashboardLockStore.getState().locked).toBe(true);
    await vi.waitFor(() =>
      expect(useAnnouncerStore.getState().message).toBe("카드 조작을 다시 잠갔습니다."),
    );
  });
});
