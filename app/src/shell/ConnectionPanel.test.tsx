import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { listSerialPorts, serialConnect, serialDisconnect, serialPortDescriptions, serialStatus } from "@/ipc/serial";
import { setVirtualMode } from "@/ipc/settings";
import { connectionInitialState, useConnectionStore } from "@/stores/connectionStore";
import { useDeviceStore } from "@/stores/deviceStore";
import { makeDevice } from "@/test/fixtures";
import { ConnectionPanel } from "./ConnectionPanel";
import { StopAllButton } from "./StopAllButton";

vi.mock("@/ipc/serial", () => ({
  listSerialPorts: vi.fn(),
  serialConnect: vi.fn(),
  serialDisconnect: vi.fn(),
  serialStatus: vi.fn(),
  serialPortDescriptions: vi.fn(),
}));

vi.mock("@/ipc/settings", () => ({
  setVirtualMode: vi.fn(),
}));

const listPortsMock = vi.mocked(listSerialPorts);
const connectMock = vi.mocked(serialConnect);
const disconnectMock = vi.mocked(serialDisconnect);
const statusMock = vi.mocked(serialStatus);
const setVirtualModeMock = vi.mocked(setVirtualMode);

const DISCONNECTED = { connected: false, port: null, baudRate: null, virtualMode: false };

describe("shell — ConnectionPanel", () => {
  beforeEach(() => {
    useConnectionStore.setState(connectionInitialState);
    localStorage.clear();
    listPortsMock.mockReset().mockResolvedValue(["COM3", "COM4"]);
    connectMock.mockReset();
    disconnectMock.mockReset();
    statusMock.mockReset().mockResolvedValue(DISCONNECTED);
    setVirtualModeMock.mockReset().mockResolvedValue(undefined as never);
  });

  it("starts closed, names the trigger by its visible text and keeps the status in its title", async () => {
    render(<ConnectionPanel />);
    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "연결 끊김" })).toHaveAttribute(
      "title",
      "연결 끊김",
    );
  });

  it("lists ports once opened", async () => {
    render(<ConnectionPanel />);
    await act(async () => {
      await Promise.resolve();
    });

    fireEvent.click(screen.getByRole("button", { name: "연결 끊김" }));
    await act(async () => {
      await Promise.resolve();
    });

    expect(listPortsMock).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("option", { name: "COM3" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "COM4" })).toBeInTheDocument();
  });

  it("connects to the selected port", async () => {
    connectMock.mockResolvedValue({
      connected: true,
      port: "COM3",
      baudRate: 115_200,
      virtualMode: false,
    });

    render(<ConnectionPanel />);
    await act(async () => {
      await Promise.resolve();
    });
    fireEvent.click(screen.getByRole("button", { name: "연결 끊김" }));
    await act(async () => {
      await Promise.resolve();
    });

    fireEvent.change(screen.getByLabelText("COM 포트"), { target: { value: "COM3" } });
    fireEvent.click(screen.getByRole("button", { name: /^연결$/ }));
    await act(async () => {
      await Promise.resolve();
    });

    expect(connectMock).toHaveBeenCalledWith({
      port: "COM3",
      baudRate: 115_200,
      virtualMode: false,
      linkKind: "xbee",
    });
    expect(screen.getByText("연결됨")).toBeInTheDocument();
  });

  it("sends the panel's selected baud rate on connect", async () => {
    connectMock.mockResolvedValue({
      connected: true,
      port: "COM3",
      baudRate: 57_600,
      virtualMode: false,
    });

    render(<ConnectionPanel />);
    await act(async () => {
      await Promise.resolve();
    });
    fireEvent.click(screen.getByRole("button", { name: "연결 끊김" }));
    await act(async () => {
      await Promise.resolve();
    });

    fireEvent.change(screen.getByLabelText("COM 포트"), { target: { value: "COM3" } });
    fireEvent.change(screen.getByLabelText("보드 레이트"), { target: { value: "57600" } });
    fireEvent.click(screen.getByRole("button", { name: /^연결$/ }));
    await act(async () => {
      await Promise.resolve();
    });

    expect(connectMock).toHaveBeenCalledWith({
      port: "COM3",
      baudRate: 57_600,
      virtualMode: false,
      linkKind: "xbee",
    });
  });

  it("records a successful connect in acc:recentPorts and renders it as a quick choice next time", async () => {
    connectMock.mockResolvedValue({
      connected: true,
      port: "COM3",
      baudRate: 115_200,
      virtualMode: false,
    });

    const { unmount } = render(<ConnectionPanel />);
    await act(async () => {
      await Promise.resolve();
    });
    fireEvent.click(screen.getByRole("button", { name: "연결 끊김" }));
    await act(async () => {
      await Promise.resolve();
    });
    fireEvent.change(screen.getByLabelText("COM 포트"), { target: { value: "COM3" } });
    fireEvent.click(screen.getByRole("button", { name: /^연결$/ }));
    await act(async () => {
      await Promise.resolve();
    });

    expect(JSON.parse(localStorage.getItem("acc:recentPorts") ?? "[]")).toEqual(["COM3"]);

    unmount();
    render(<ConnectionPanel />);
    await act(async () => {
      await Promise.resolve();
    });
    fireEvent.click(screen.getByRole("button", { name: "연결 끊김" }));
    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.getByRole("button", { name: "COM3" })).toBeInTheDocument();
  });

  it("ignores corrupt acc:recentPorts storage instead of throwing", async () => {
    localStorage.setItem("acc:recentPorts", "not json");

    expect(() => render(<ConnectionPanel />)).not.toThrow();
    await act(async () => {
      await Promise.resolve();
    });

    fireEvent.click(screen.getByRole("button", { name: "연결 끊김" }));
    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.queryByRole("button", { name: "COM3" })).not.toBeInTheDocument();
  });

  it("renders the virtual mode description text", async () => {
    render(<ConnectionPanel />);
    await act(async () => {
      await Promise.resolve();
    });
    fireEvent.click(screen.getByRole("button", { name: "연결 끊김" }));
    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.getByText("가상 장치 시뮬레이션 활성화")).toBeInTheDocument();
  });

  it("connects over a direct cable and says the board has not answered yet", async () => {
    const linked = { connected: true, port: "COM3", baudRate: 115_200, virtualMode: false, linkKind: "direct" as const };
    connectMock.mockResolvedValue(linked);

    render(<ConnectionPanel />);
    await act(async () => {
      await Promise.resolve();
    });
    fireEvent.click(screen.getByRole("button", { name: "연결 끊김" }));
    await act(async () => {
      await Promise.resolve();
    });

    fireEvent.change(screen.getByLabelText("연결 방식"), { target: { value: "direct" } });
    fireEvent.change(screen.getByLabelText("COM 포트"), { target: { value: "COM3" } });
    fireEvent.click(screen.getByRole("button", { name: /^연결$/ }));
    await act(async () => {
      await Promise.resolve();
    });

    expect(connectMock).toHaveBeenCalledWith({
      port: "COM3",
      baudRate: 115_200,
      virtualMode: false,
      linkKind: "direct",
    });
    expect(screen.getByText("케이블 열림 · 보드 확인 중")).toBeInTheDocument();
    expect(screen.queryByText("연결됨")).not.toBeInTheDocument();

    act(() => useConnectionStore.getState().applyBoardState({ ...linked, boardResponding: false }));
    expect(screen.getByRole("button", { name: "COM3 보드 응답 없음" })).toBeInTheDocument();
    expect(screen.getByText("케이블 열림 · 보드 응답 없음")).toBeInTheDocument();

    act(() => useConnectionStore.getState().applyBoardState({ ...linked, boardResponding: true }));
    expect(screen.getByRole("button", { name: "COM3 보드 응답함" })).toBeInTheDocument();
  });

  it("starts on the saved link kind and labels ports with their USB description", async () => {
    statusMock.mockResolvedValue({ ...DISCONNECTED, linkKind: "direct" });
    vi.mocked(serialPortDescriptions).mockResolvedValue({ COM4: "CP2102 USB to UART" });

    render(<ConnectionPanel />);
    await act(async () => {
      await Promise.resolve();
    });
    fireEvent.click(screen.getByRole("button", { name: "연결 끊김" }));
    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.getByLabelText("연결 방식")).toHaveValue("direct");
    expect(screen.getByRole("option", { name: "COM3" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "COM4 — CP2102 USB to UART" })).toHaveValue("COM4");
  });

  it("disconnects an active connection", async () => {
    statusMock.mockResolvedValue({
      connected: true,
      port: "COM3",
      baudRate: 115_200,
      virtualMode: false,
    });
    disconnectMock.mockResolvedValue(DISCONNECTED);

    render(<ConnectionPanel />);
    await act(async () => {
      await Promise.resolve();
    });
    // The chip reads 「COM3 연결됨」; the baud rate moves to its tooltip (N-3).
    const chip = screen.getByRole("button", { name: "COM3 연결됨" });
    expect(chip).toHaveAttribute("title", "COM3에 115200bps로 연결돼 있습니다");
    fireEvent.click(chip);
    await act(async () => {
      await Promise.resolve();
    });

    fireEvent.click(screen.getByRole("button", { name: "연결 해제" }));
    await act(async () => {
      await Promise.resolve();
    });

    expect(disconnectMock).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "연결 끊김" })).toBeInTheDocument();
  });

  it("enables connecting in virtual mode without a port and persists the toggle", async () => {
    connectMock.mockResolvedValue({
      connected: true,
      port: null,
      baudRate: 115_200,
      virtualMode: true,
    });

    render(<ConnectionPanel />);
    await act(async () => {
      await Promise.resolve();
    });
    fireEvent.click(screen.getByRole("button", { name: "연결 끊김" }));
    await act(async () => {
      await Promise.resolve();
    });

    const connectButton = screen.getByRole("button", { name: /^연결$/ });
    expect(connectButton).toBeDisabled();

    fireEvent.click(screen.getByRole("switch", { name: "가상 모드" }));
    await act(async () => {
      await Promise.resolve();
    });

    expect(setVirtualModeMock).toHaveBeenCalledWith(true);
    expect(connectButton).not.toBeDisabled();

    fireEvent.click(connectButton);
    await act(async () => {
      await Promise.resolve();
    });

    expect(connectMock).toHaveBeenCalledWith({ port: "", baudRate: 115_200, virtualMode: true, linkKind: "xbee" });
  });

  it("connects to a typed port path instead of the enumerated selection", async () => {
    connectMock.mockResolvedValue({
      connected: true,
      port: "/tmp/ttyVD0",
      baudRate: 115_200,
      virtualMode: false,
    });

    render(<ConnectionPanel />);
    await act(async () => {
      await Promise.resolve();
    });
    fireEvent.click(screen.getByRole("button", { name: "연결 끊김" }));
    await act(async () => {
      await Promise.resolve();
    });

    fireEvent.change(screen.getByLabelText("포트 경로 직접 입력"), {
      target: { value: "/tmp/ttyVD0" },
    });
    expect(screen.getByRole("switch", { name: "가상 모드" })).not.toBeChecked();

    fireEvent.click(screen.getByRole("button", { name: /^연결$/ }));
    await act(async () => {
      await Promise.resolve();
    });

    expect(connectMock).toHaveBeenCalledWith({
      port: "/tmp/ttyVD0",
      baudRate: 115_200,
      virtualMode: false,
      linkKind: "xbee",
    });
    expect(setVirtualModeMock).not.toHaveBeenCalled();
    expect(screen.getByRole("switch", { name: "가상 모드" })).not.toBeChecked();
  });

  it("colors the connection error headline via --conn-critical", async () => {
    connectMock.mockRejectedValue(new Error("connect failed"));

    render(<ConnectionPanel />);
    await act(async () => {
      await Promise.resolve();
    });

    fireEvent.click(screen.getByRole("button", { name: "연결 끊김" }));
    await act(async () => {
      await Promise.resolve();
    });

    fireEvent.change(screen.getByLabelText("COM 포트"), { target: { value: "COM3" } });
    fireEvent.click(screen.getByRole("button", { name: /^연결$/ }));
    await act(async () => {
      await Promise.resolve();
    });

    const errorParagraph = screen.getByText("COM3 포트에 연결하지 못했습니다.");
    expect(errorParagraph.className).toContain("text-[var(--conn-critical)]");
    expect(errorParagraph.className).not.toContain("text-red-500");
  });

  it("closes when clicking outside the panel", async () => {
    render(<ConnectionPanel />);
    await act(async () => {
      await Promise.resolve();
    });

    fireEvent.click(screen.getByRole("button", { name: "연결 끊김" }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    fireEvent.mouseDown(document.body);

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("tells assistive tech the trigger opens a dialog and whether it is open", async () => {
    render(<ConnectionPanel />);
    await act(async () => {
      await Promise.resolve();
    });
    const trigger = screen.getByRole("button", { name: "연결 끊김" });
    expect(trigger).toHaveAttribute("aria-haspopup", "dialog");
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(trigger).not.toHaveAttribute("aria-controls");

    fireEvent.click(trigger);
    await act(async () => {
      await Promise.resolve();
    });
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(trigger).toHaveAttribute("aria-controls", screen.getByRole("dialog").id);

    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("moves focus into the popover when it opens", async () => {
    render(<ConnectionPanel />);
    await act(async () => {
      await Promise.resolve();
    });

    fireEvent.click(screen.getByRole("button", { name: "연결 끊김" }));
    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.getByLabelText("COM 포트")).toHaveFocus();
  });
});

/** The popover is not modal, so the global Escape stop-all must not be blocked by its mere presence. */
describe("shell — ConnectionPanel × StopAllButton Escape", () => {
  beforeEach(() => {
    useConnectionStore.setState(connectionInitialState);
    localStorage.clear();
    listPortsMock.mockReset().mockResolvedValue(["COM3", "COM4"]);
    statusMock.mockReset().mockResolvedValue(DISCONNECTED);
  });

  it("first Escape closes the popover and returns focus to the trigger; the second opens the stop-all confirm", async () => {
    const linked = { connected: true, port: "COM3", baudRate: 115_200, virtualMode: false };
    statusMock.mockResolvedValue(linked);
    useConnectionStore.setState({ status: linked });
    useDeviceStore.setState({ devices: { 1: makeDevice({ id: 1 }) }, order: [1] });
    render(
      <>
        <ConnectionPanel />
        <StopAllButton />
      </>,
    );
    await act(async () => {
      await Promise.resolve();
    });
    const trigger = screen.getByRole("button", { name: /COM3/ });
    fireEvent.click(trigger);
    await act(async () => {
      await Promise.resolve();
    });
    // Not a form control, so the stop-all form-field exception does not mask the result.
    const refresh = screen.getByRole("button", { name: "포트 새로고침" });
    refresh.focus();

    expect(fireEvent.keyDown(refresh, { key: "Escape" })).toBe(false);

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("dialog", { name: "전체 정지 확인" })).not.toBeInTheDocument();

    fireEvent.keyDown(trigger, { key: "Escape" });

    expect(screen.getByRole("dialog", { name: "전체 정지 확인" })).toBeInTheDocument();
    act(() => useDeviceStore.setState({ devices: {}, order: [] }));
  });
});
