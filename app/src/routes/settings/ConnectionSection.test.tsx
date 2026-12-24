import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { listSerialPorts, serialStatus } from "@/ipc/serial";
import { getAppSettings } from "@/ipc/settings";
import { connectionInitialState, useConnectionStore } from "@/stores/connectionStore";
import { openConnectionPanel } from "@/shell/connectionPanelEvents";
import type { AppSettingsDto } from "@/ipc/AppSettingsDto";
import { describeBackendError } from "@/ipc/backendErrors";
import { ConnectionSection } from "./ConnectionSection";

vi.mock("@/ipc/serial", () => ({
  listSerialPorts: vi.fn(),
  serialConnect: vi.fn(),
  serialDisconnect: vi.fn(),
  serialStatus: vi.fn(),
}));

vi.mock("@/ipc/settings", () => ({
  getAppSettings: vi.fn(),
  setLastPortAutoConnect: vi.fn(),
}));

vi.mock("@/shell/connectionPanelEvents", () => ({
  openConnectionPanel: vi.fn(),
}));

const DEFAULT_SETTINGS: AppSettingsDto = {
  lastComPort: "",
  lastBaudRate: 115_200,
  theme: "Default",
  isVirtualModeEnabled: false,
  isLastPortAutoConnectEnabled: false,
  language: "ko",
  responseTimeoutSeconds: 5,
  isPeriodicPingEnabled: false,
  pingIntervalSeconds: 60,
  pingMissThreshold: 3,
  pingCountryCode: "KR",
  pingTimeZoneId: "Asia/Seoul",
  scanStartId: 1,
  scanEndId: 255,
};

const listPortsMock = vi.mocked(listSerialPorts);
const statusMock = vi.mocked(serialStatus);
const getAppSettingsMock = vi.mocked(getAppSettings);
const openConnectionPanelMock = vi.mocked(openConnectionPanel);

describe("Settings — Connection section", () => {
  beforeEach(() => {
    useConnectionStore.setState(connectionInitialState);
    listPortsMock.mockReset().mockResolvedValue([]);
    statusMock.mockReset().mockResolvedValue({
      connected: false,
      port: null,
      baudRate: null,
      virtualMode: false,
    });
    getAppSettingsMock.mockReset().mockResolvedValue(DEFAULT_SETTINGS);
    openConnectionPanelMock.mockReset();
  });

  it("keeps baud rate and last-port auto-connect, and links to the connection panel", async () => {
    render(<ConnectionSection />);

    expect(screen.getByText("연결 설정")).toBeInTheDocument();
    expect(screen.getByLabelText("보드 레이트")).toBeInTheDocument();
    expect(screen.getByLabelText("이전 포트 자동연결")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "연결" })).toBeInTheDocument();

    // Flushes the rejected IPC call (no Tauri backend in tests) so later tests start clean.
    await act(async () => {
      await Promise.resolve();
    });
  });

  it("shows last-port auto-connect on when there is no backend to read it from", async () => {
    getAppSettingsMock.mockRejectedValue(new Error("no tauri backend"));
    render(<ConnectionSection />);

    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.getByRole("switch", { name: "이전 포트 자동연결" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
  });

  it("shows last-port auto-connect off when the saved setting is off", async () => {
    getAppSettingsMock.mockResolvedValue({ ...DEFAULT_SETTINGS, isLastPortAutoConnectEnabled: false });
    render(<ConnectionSection />);

    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.getByRole("switch", { name: "이전 포트 자동연결" })).toHaveAttribute(
      "aria-checked",
      "false",
    );
  });

  it("writes a changed baud rate to the shared connection store", async () => {
    render(<ConnectionSection />);

    await act(async () => {
      await Promise.resolve();
    });

    fireEvent.change(screen.getByLabelText("보드 레이트"), { target: { value: "57600" } });

    expect(useConnectionStore.getState().baudRate).toBe(57_600);
  });

  it("colors the connection error headline via --conn-critical", async () => {
    render(<ConnectionSection />);

    await act(async () => {
      await Promise.resolve();
    });

    act(() => {
      useConnectionStore.setState({
        error: { ...describeBackendError("connect failed"), operation: "connect" },
        lastConnect: { port: "COM3", baudRate: 115_200, virtualMode: false, linkKind: "xbee" },
      });
    });

    const errorParagraph = screen.getByText("COM3 포트에 연결하지 못했습니다.");
    expect(errorParagraph.className).toContain("text-[var(--conn-critical)]");
    expect(errorParagraph.className).not.toContain("text-red-500");
  });

  it("shows a hint and a refresh button when no port is found, and refresh re-lists ports", async () => {
    render(<ConnectionSection />);
    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.getByText("포트가 없습니다. USB 수신기를 꽂았는지 확인하십시오.")).toBeInTheDocument();
    expect(listPortsMock).toHaveBeenCalledTimes(1);

    listPortsMock.mockResolvedValue(["COM5"]);
    fireEvent.click(screen.getByRole("button", { name: "포트 새로 찾기" }));
    await act(async () => {
      await Promise.resolve();
    });

    expect(listPortsMock).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("option", { name: "COM5" })).toBeInTheDocument();
    expect(screen.getByLabelText("COM 포트")).toHaveValue("COM5");
    expect(screen.queryByText("포트가 없습니다. USB 수신기를 꽂았는지 확인하십시오.")).toBeNull();
  });

  it("shows the port selector populated from the shared connection store", async () => {
    listPortsMock.mockResolvedValue(["/tmp/ttyVD-gui", "COM3"]);
    render(<ConnectionSection />);

    expect(await screen.findByRole("option", { name: "/tmp/ttyVD-gui" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "COM3" })).toBeInTheDocument();
  });

  it("shows the connected port name and baud rate as the field description", async () => {
    statusMock.mockResolvedValue({
      connected: true,
      port: "/tmp/ttyVD-gui",
      baudRate: 115_200,
      virtualMode: false,
    });
    render(<ConnectionSection />);

    expect(await screen.findByText("/tmp/ttyVD-gui 연결됨 · 115200bps")).toBeInTheDocument();
  });

  it("shows disconnected text when there is no active connection", async () => {
    render(<ConnectionSection />);

    expect(await screen.findByText("연결 끊김")).toBeInTheDocument();
  });

  it("defaults the selection to the connected port, adding it as an option when the enumerator did not return it", async () => {
    listPortsMock.mockResolvedValue(["COM1", "COM3"]);
    statusMock.mockResolvedValue({
      connected: true,
      port: "/tmp/ttyVD-gui",
      baudRate: 115_200,
      virtualMode: false,
    });

    render(<ConnectionSection />);

    const select = (await screen.findByLabelText("COM 포트")) as HTMLSelectElement;
    expect(select).toHaveValue("/tmp/ttyVD-gui");
    expect(screen.getByRole("option", { name: "/tmp/ttyVD-gui" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "COM1" })).toBeInTheDocument();
  });

  it("falls back to lastComPort from app settings when disconnected", async () => {
    listPortsMock.mockResolvedValue(["COM3", "COM5"]);
    getAppSettingsMock.mockResolvedValue({ ...DEFAULT_SETTINGS, lastComPort: "COM5" });

    render(<ConnectionSection />);

    const select = (await screen.findByLabelText("COM 포트")) as HTMLSelectElement;
    expect(select).toHaveValue("COM5");
  });

  it("opens the connection panel with the selected port", async () => {
    listPortsMock.mockResolvedValue(["/tmp/ttyVD-gui"]);
    render(<ConnectionSection />);
    await screen.findByRole("option", { name: "/tmp/ttyVD-gui" });

    fireEvent.change(screen.getByLabelText("COM 포트"), {
      target: { value: "/tmp/ttyVD-gui" },
    });
    fireEvent.click(screen.getByRole("button", { name: "연결" }));

    expect(openConnectionPanelMock).toHaveBeenCalledWith("/tmp/ttyVD-gui");
  });
});
