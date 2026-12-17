import { afterEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router";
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
      <MemoryRouter>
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
      <MemoryRouter>
        <DeviceDetailPage deviceId={3} />
      </MemoryRouter>,
    );
    await flushIpc();

    const motion = screen.getByRole("heading", { name: "모션 제어" });
    const fileInfo = screen.getByRole("heading", { name: "파일 정보" });
    expect(motion.compareDocumentPosition(fileInfo) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("has the five tabs in order 재생 · 전원 · 파일 관리 · 모션 파일 · 점검", async () => {
    render(
      <MemoryRouter>
        <DeviceDetailPage deviceId={3} />
      </MemoryRouter>,
    );
    await flushIpc();

    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "재생",
      "전원",
      "파일 관리",
      "모션 파일",
      "점검",
    ]);
  });

  it("파일 관리 shows the device file browser right away, with no expand toggle and no motion transfer", async () => {
    render(
      <MemoryRouter>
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
    expect(screen.getByRole("region", { name: "장치 파일" })).toBeInTheDocument();
    expect(screen.getByText("선택된 파일 없음")).toBeInTheDocument();
    const panel = screen.getByRole("tabpanel", { name: "파일 관리" });
    expect(panel.querySelector("[aria-expanded]")).toBeNull();
    expect(screen.queryByText("장치에서 받기")).not.toBeInTheDocument();
    expect(screen.queryByText("장치로 보내기")).not.toBeInTheDocument();
  });

  it("deep link ?tab=motion-files opens 모션 파일 with the receive/send cards and no file editor", async () => {
    render(
      <MemoryRouter initialEntries={["/devices/3?tab=motion-files"]}>
        <DeviceDetailPage deviceId={3} />
      </MemoryRouter>,
    );
    await flushIpc();

    expect(screen.getByRole("tab", { name: "모션 파일" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel", { name: "모션 파일" })).toBeInTheDocument();
    expect(screen.getByText("장치에서 받기")).toBeInTheDocument();
    expect(screen.getByText("장치로 보내기")).toBeInTheDocument();
    expect(screen.queryByText("선택된 파일 없음")).not.toBeInTheDocument();
  });

  it("재생 tab's 파일 바꾸기 switches to 모션 파일", async () => {
    render(
      <MemoryRouter initialEntries={["/devices/3"]}>
        <LocationProbe />
        <DeviceDetailPage deviceId={3} />
      </MemoryRouter>,
    );
    await flushIpc();

    fireEvent.click(screen.getByRole("button", { name: "파일 바꾸기" }));

    expect(screen.getByRole("tab", { name: "모션 파일" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByTestId("location")).toHaveTextContent("/devices/3?tab=motion-files");
  });

  it("digit shortcuts follow the page's tab order: 4 → 모션 파일, 5 → 점검", async () => {
    render(
      <MemoryRouter initialEntries={["/devices/3"]}>
        <LocationProbe />
        <DeviceDetailPage deviceId={3} />
      </MemoryRouter>,
    );
    await flushIpc();

    fireEvent.keyDown(document.body, { code: "Digit4", key: "4" });
    expect(screen.getByRole("tab", { name: "모션 파일" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByTestId("location")).toHaveTextContent("/devices/3?tab=motion-files");

    fireEvent.keyDown(document.body, { code: "Digit5", key: "5" });
    expect(screen.getByRole("tab", { name: "점검" })).toHaveAttribute("aria-selected", "true");
  });

  it("End from 재생 lands on 점검 and ArrowLeft from 점검 on 모션 파일", async () => {
    render(
      <MemoryRouter initialEntries={["/devices/3"]}>
        <DeviceDetailPage deviceId={3} />
      </MemoryRouter>,
    );
    await flushIpc();

    const overview = screen.getByRole("tab", { name: "재생" });
    overview.focus();
    fireEvent.keyDown(overview, { key: "End" });
    await flushIpc();
    const inspect = screen.getByRole("tab", { name: "점검" });
    expect(inspect).toHaveAttribute("aria-selected", "true");

    fireEvent.keyDown(inspect, { key: "ArrowLeft" });
    await flushIpc();
    expect(screen.getByRole("tab", { name: "모션 파일" })).toHaveAttribute("aria-selected", "true");
  });

  it("점검 tab shows the motor grid and none of the Overview cards", async () => {
    render(
      <MemoryRouter>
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
      <MemoryRouter>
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
      <MemoryRouter>
        <DeviceDetailPage deviceId={3} />
      </MemoryRouter>,
    );
    await flushIpc();

    const alert = screen
      .getAllByRole("alert")
      .find((el) => el.textContent?.includes("장치 상태를 불러오지 못했습니다."));
    expect(alert).toBeDefined();
    expect(alert!.className).toMatch(/border-\[var\(--conn-critical\)\]/);
    expect(alert!.className).not.toMatch(/text-red-500/);
  });

  it("deep link ?tab=power opens the 전원 tab", async () => {
    render(
      <MemoryRouter initialEntries={["/devices/3?tab=power"]}>
        <DeviceDetailPage deviceId={3} />
      </MemoryRouter>,
    );
    await flushIpc();

    expect(screen.getByRole("tab", { name: "전원" })).toHaveAttribute("aria-selected", "true");
  });

  it("falls back to the 재생 tab for an invalid ?tab=", async () => {
    render(
      <MemoryRouter initialEntries={["/devices/3?tab=bogus"]}>
        <DeviceDetailPage deviceId={3} />
      </MemoryRouter>,
    );
    await flushIpc();

    expect(screen.getByRole("tab", { name: "재생" })).toHaveAttribute("aria-selected", "true");
  });

  it("clicking a tab updates the ?tab= query (with history replace)", async () => {
    render(
      <MemoryRouter initialEntries={["/devices/3"]}>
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
      <MemoryRouter initialEntries={["/devices/3"]}>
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
      <MemoryRouter initialEntries={["/devices/3?tab=power"]}>
        <DeviceDetailPage deviceId={3} />
      </MemoryRouter>,
    );
    await flushIpc();

    fireEvent.click(screen.getByRole("button", { name: "도움말" }));

    expect(useHelpStore.getState().topicId).toBe(getTopicForScreen("ko", "device/power")?.id);
  });

  it.each([
    ["motion-files", "모션-파일"],
    ["files", "장치-파일-고급"],
  ])("도움말 on ?tab=%s opens the device-files topic at #%s", async (tab, anchor) => {
    render(
      <MemoryRouter initialEntries={[`/devices/3?tab=${tab}`]}>
        <DeviceDetailPage deviceId={3} />
      </MemoryRouter>,
    );
    await flushIpc();

    fireEvent.click(screen.getByRole("button", { name: "도움말" }));

    expect(useHelpStore.getState().topicId).toBe(getTopicForScreen("ko", "device/files")?.id);
    expect(useHelpStore.getState().anchor).toBe(anchor);
  });

  it("does not start device 1's file listing when the device changes while its ping is pending", async () => {
    const original = useDeviceDetailStore.getState();
    const ping1 = deferred<void>();
    const loadDevice = vi.fn((id: number) => (id === 1 ? ping1.promise : Promise.resolve()));
    const fetchFiles = vi.fn(() => Promise.resolve());
    useDeviceDetailStore.setState({ loadDevice, fetchFiles });
    try {
      const { rerender } = render(
        <MemoryRouter>
          <DeviceDetailPage deviceId={1} />
        </MemoryRouter>,
      );
      rerender(
        <MemoryRouter>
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
