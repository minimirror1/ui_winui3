import { afterEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { ROUTER_FUTURE } from "@/routerFuture";
import { DeviceDetailPage } from "./DeviceDetailPage";
import { useDeviceDetailStore } from "@/stores/deviceDetailStore";
import { useHelpStore } from "@/stores/helpStore";
import { getTopicForScreen } from "@/manual";
import { deferred } from "@/test/fixtures";

/** Flushes the rejected `devicePing`/`deviceGetMotors` IPC calls (no Tauri backend in tests). */
async function flushIpc() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

function LocationProbe() {
  const location = useLocation();
  return (
    <span data-testid="location">
      {location.pathname}
      {location.search}
    </span>
  );
}

describe("DeviceDetailPage", () => {
  afterEach(() => {
    useDeviceDetailStore.getState().reset();
    act(() => {
      useHelpStore.getState().close();
    });
  });

  it("opens on the Overview tab with the motion control and file info cards, and no motor card", async () => {
    render(
      <MemoryRouter future={ROUTER_FUTURE}>
        <DeviceDetailPage deviceId={3} />
      </MemoryRouter>,
    );
    await flushIpc();

    expect(screen.getByRole("tab", { name: "재생" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("모션 제어")).toBeInTheDocument();
    expect(screen.getByText("파일 정보")).toBeInTheDocument();
    expect(screen.queryByText("모터")).not.toBeInTheDocument();
  });

  it("puts 모션 제어 above 파일 정보 on the 재생 tab", async () => {
    render(
      <MemoryRouter future={ROUTER_FUTURE}>
        <DeviceDetailPage deviceId={3} />
      </MemoryRouter>,
    );
    await flushIpc();

    const motion = screen.getByRole("heading", { name: "모션 제어" });
    const fileInfo = screen.getByRole("heading", { name: "파일 정보" });
    expect(motion.compareDocumentPosition(fileInfo) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("switches to the 파일 관리 tab and stops showing the Overview cards", async () => {
    render(
      <MemoryRouter future={ROUTER_FUTURE}>
        <DeviceDetailPage deviceId={3} />
      </MemoryRouter>,
    );
    await flushIpc();

    fireEvent.click(screen.getByRole("tab", { name: "파일 관리" }));

    expect(screen.getByRole("tab", { name: "파일 관리" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.queryByText("모션 제어")).not.toBeInTheDocument();
    expect(screen.getByText("장치에서 받기")).toBeInTheDocument();
    expect(screen.queryByText("선택된 파일 없음")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "장치 파일 (고급)" }));

    expect(screen.getByText("선택된 파일 없음")).toBeInTheDocument();
  });

  it("재생 tab's 파일 바꾸기 switches to 파일 관리", async () => {
    render(
      <MemoryRouter future={ROUTER_FUTURE}>
        <DeviceDetailPage deviceId={3} />
      </MemoryRouter>,
    );
    await flushIpc();

    fireEvent.click(screen.getByRole("button", { name: "파일 바꾸기" }));

    expect(screen.getByRole("tab", { name: "파일 관리" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  it("점검 tab shows the motor grid and none of the Overview cards", async () => {
    render(
      <MemoryRouter future={ROUTER_FUTURE}>
        <DeviceDetailPage deviceId={3} />
      </MemoryRouter>,
    );
    await flushIpc();

    fireEvent.click(screen.getByRole("tab", { name: "점검" }));

    expect(screen.getByRole("tab", { name: "점검" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("모터")).toBeInTheDocument();
    expect(screen.queryByText("모션 제어")).not.toBeInTheDocument();
  });

  it("switches to the Power tab, which opens with the relay locked", async () => {
    render(
      <MemoryRouter future={ROUTER_FUTURE}>
        <DeviceDetailPage deviceId={3} />
      </MemoryRouter>,
    );
    await flushIpc();

    fireEvent.click(screen.getByRole("tab", { name: "전원" }));

    expect(screen.getByRole("heading", { name: /전원 릴레이/ })).toBeInTheDocument();
    expect(screen.getByText("● 안전 잠금")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "전원 인가 (ON)" })).toBeDisabled();
    expect(screen.queryByText("모션 제어")).not.toBeInTheDocument();
  });

  it("shows the load error when the device cannot be reached (no Tauri backend)", async () => {
    render(
      <MemoryRouter future={ROUTER_FUTURE}>
        <DeviceDetailPage deviceId={3} />
      </MemoryRouter>,
    );
    await flushIpc();

    const alert = screen
      .getAllByRole("alert")
      .find((el) => el.textContent?.includes("장치 상태를 불러오지 못했어요."));
    expect(alert).toBeDefined();
    expect(alert!.className).toMatch(/border-\[var\(--conn-critical\)\]/);
    expect(alert!.className).not.toMatch(/text-red-500/);
  });

  it("deep link ?tab=power opens the 전원 tab", async () => {
    render(
      <MemoryRouter future={ROUTER_FUTURE} initialEntries={["/devices/3?tab=power"]}>
        <DeviceDetailPage deviceId={3} />
      </MemoryRouter>,
    );
    await flushIpc();

    expect(screen.getByRole("tab", { name: "전원" })).toHaveAttribute("aria-selected", "true");
  });

  it("falls back to the 재생 tab for an invalid ?tab=", async () => {
    render(
      <MemoryRouter future={ROUTER_FUTURE} initialEntries={["/devices/3?tab=bogus"]}>
        <DeviceDetailPage deviceId={3} />
      </MemoryRouter>,
    );
    await flushIpc();

    expect(screen.getByRole("tab", { name: "재생" })).toHaveAttribute("aria-selected", "true");
  });

  it("clicking a tab updates the ?tab= query (with history replace)", async () => {
    render(
      <MemoryRouter future={ROUTER_FUTURE} initialEntries={["/devices/3"]}>
        <LocationProbe />
        <DeviceDetailPage deviceId={3} />
      </MemoryRouter>,
    );
    await flushIpc();

    fireEvent.click(screen.getByRole("tab", { name: "전원" }));

    expect(screen.getByTestId("location")).toHaveTextContent("/devices/3?tab=power");
  });

  it("ArrowRight moves to the next tab, updates ?tab= and labels the panel with that tab", async () => {
    render(
      <MemoryRouter future={ROUTER_FUTURE} initialEntries={["/devices/3"]}>
        <LocationProbe />
        <DeviceDetailPage deviceId={3} />
      </MemoryRouter>,
    );
    await flushIpc();

    expect(screen.getByRole("tablist", { name: "장치 화면 구역" })).toBeInTheDocument();
    const overview = screen.getByRole("tab", { name: "재생" });
    expect(screen.getByRole("tabpanel", { name: "재생" })).toHaveAttribute(
      "id",
      overview.getAttribute("aria-controls"),
    );

    overview.focus();
    fireEvent.keyDown(overview, { key: "ArrowRight" });
    await flushIpc();

    const power = screen.getByRole("tab", { name: "전원" });
    expect(power).toHaveAttribute("aria-selected", "true");
    expect(power).toHaveFocus();
    expect(screen.getByTestId("location")).toHaveTextContent("/devices/3?tab=power");
    expect(screen.getByRole("tabpanel", { name: "전원" })).toBeInTheDocument();
    expect(screen.getAllByRole("tabpanel")).toHaveLength(1);
  });

  it("renders a 도움말 button next to the tab strip that opens help for the active tab", async () => {
    render(
      <MemoryRouter future={ROUTER_FUTURE} initialEntries={["/devices/3?tab=power"]}>
        <DeviceDetailPage deviceId={3} />
      </MemoryRouter>,
    );
    await flushIpc();

    fireEvent.click(screen.getByRole("button", { name: "도움말" }));

    expect(useHelpStore.getState().topicId).toBe(getTopicForScreen("ko", "device/power")?.id);
  });

  it("does not start device 1's file listing when the device changes while its ping is pending", async () => {
    const original = useDeviceDetailStore.getState();
    const ping1 = deferred<void>();
    const loadDevice = vi.fn((id: number) => (id === 1 ? ping1.promise : Promise.resolve()));
    const fetchFiles = vi.fn(() => Promise.resolve());
    useDeviceDetailStore.setState({ loadDevice, fetchFiles });
    try {
      const { rerender } = render(
        <MemoryRouter future={ROUTER_FUTURE}>
          <DeviceDetailPage deviceId={1} />
        </MemoryRouter>,
      );
      rerender(
        <MemoryRouter future={ROUTER_FUTURE}>
          <DeviceDetailPage deviceId={2} />
        </MemoryRouter>,
      );
      await act(async () => {
        ping1.resolve();
      });
      await flushIpc();

      expect(fetchFiles.mock.calls).toEqual([[2]]);
    } finally {
      useDeviceDetailStore.setState({
        loadDevice: original.loadDevice,
        fetchFiles: original.fetchFiles,
      });
    }
  });
});
