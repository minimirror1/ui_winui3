import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { useTrafficStore } from "@/stores/trafficStore";
import { SidebarTrafficIndicators } from "./SidebarTrafficIndicators";

const IDLE_STATE = {
  serialRxActive: false,
  serialTxActive: false,
  serverOnline: false,
  serverUplinkActive: false,
  serverDownlinkActive: false,
};

const DOTS = [
  { testId: "sidebar-serial-tx", flag: "serialTxActive", color: "var(--traffic-tx-active)" },
  { testId: "sidebar-serial-rx", flag: "serialRxActive", color: "var(--traffic-rx-active)" },
  { testId: "sidebar-server-uplink", flag: "serverUplinkActive", color: "var(--traffic-tx-active)" },
  { testId: "sidebar-server-downlink", flag: "serverDownlinkActive", color: "var(--traffic-rx-active)" },
] as const;

describe("shell — SidebarTrafficIndicators", () => {
  afterEach(() => {
    act(() => {
      useTrafficStore.setState(IDLE_STATE);
    });
  });

  it("renders a serial row and a server row as named buttons", () => {
    render(<SidebarTrafficIndicators onNavigate={vi.fn()} />);

    const serial = screen.getByRole("button", { name: "시리얼 송수신 — 진단 › 시리얼 모니터 열기" });
    const server = screen.getByRole("button", { name: "서버 송수신 (오프라인) — 진단 › 연결 상태 열기" });
    expect(serial).toHaveAttribute("title", "시리얼 송수신 — 진단 › 시리얼 모니터 열기");
    expect(serial).toHaveTextContent("시리얼송신수신");
    expect(server).toHaveTextContent("서버송신수신");
  });

  it("shows every dot idle when there is no traffic", () => {
    render(<SidebarTrafficIndicators onNavigate={vi.fn()} />);

    for (const { testId } of DOTS) {
      expect(screen.getByTestId(testId).style.backgroundColor).toBe("var(--traffic-idle)");
    }
  });

  it.each(DOTS)("lights only $testId with $color when $flag is set", ({ testId, flag, color }) => {
    act(() => {
      useTrafficStore.setState({ ...IDLE_STATE, [flag]: true });
    });
    render(<SidebarTrafficIndicators onNavigate={vi.fn()} />);

    expect(screen.getByTestId(testId).style.backgroundColor).toBe(color);
    expect(screen.getByTestId(testId)).toHaveAttribute("title", expect.stringMatching(/: active$/));
    for (const other of DOTS.filter((dot) => dot.testId !== testId)) {
      expect(screen.getByTestId(other.testId).style.backgroundColor).toBe("var(--traffic-idle)");
    }
  });

  it("reflects server online in the server row's name and label", () => {
    act(() => {
      useTrafficStore.setState({ ...IDLE_STATE, serverOnline: true });
    });
    render(<SidebarTrafficIndicators onNavigate={vi.fn()} />);

    screen.getByRole("button", { name: "서버 송수신 (온라인) — 진단 › 연결 상태 열기" });
    expect(screen.getByTestId("sidebar-server-label").className).not.toContain("muted-foreground");
  });

  it("navigates to the serial monitor and the connection status", () => {
    const onNavigate = vi.fn();
    render(<SidebarTrafficIndicators onNavigate={onNavigate} />);

    fireEvent.click(screen.getByRole("button", { name: /^시리얼/ }));
    expect(onNavigate).toHaveBeenLastCalledWith("/diagnostics/serial");

    fireEvent.click(screen.getByRole("button", { name: /^서버/ }));
    expect(onNavigate).toHaveBeenLastCalledWith("/diagnostics/status");
  });
});
