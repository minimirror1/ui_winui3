import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { useTrafficStore } from "@/stores/trafficStore";
import { RailIndicators } from "./RailIndicators";

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(() => Promise.resolve(vi.fn())),
}));

const navigateMock = vi.fn();
vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router-dom")>();
  return { ...actual, useNavigate: () => navigateMock };
});

const IDLE_STATE = {
  serialRxActive: false,
  serialTxActive: false,
  serverOnline: false,
  serverUplinkActive: false,
  serverDownlinkActive: false,
};

describe("shell — RailIndicators", () => {
  afterEach(() => {
    act(() => {
      useTrafficStore.setState(IDLE_STATE);
    });
    vi.useRealTimers();
  });

  it("colors the RX dot active and leaves TX idle (SerialTrafficIndicatorState RX/TX independence)", () => {
    act(() => {
      useTrafficStore.setState({ ...IDLE_STATE, serialRxActive: true });
    });

    const { getByTestId } = render(<MemoryRouter><RailIndicators /></MemoryRouter>);

    expect(getByTestId("traffic-dot-serial-rx").style.backgroundColor).toBe("var(--traffic-rx-active)");
    expect(getByTestId("traffic-dot-serial-tx").style.backgroundColor).toBe("var(--traffic-idle)");
  });

  it("colors the server status dot online with --traffic-online", () => {
    act(() => {
      useTrafficStore.setState({ ...IDLE_STATE, serverOnline: true });
    });

    const { getByTestId } = render(<MemoryRouter><RailIndicators /></MemoryRouter>);

    expect(getByTestId("traffic-dot-server-status").style.backgroundColor).toBe("var(--traffic-online)");
    expect(getByTestId("traffic-dot-server-uplink").style.backgroundColor).toBe("var(--traffic-idle)");
    expect(getByTestId("traffic-dot-server-downlink").style.backgroundColor).toBe("var(--traffic-idle)");
  });

  it("reuses TX's color for uplink and RX's for downlink (MainWindow.xaml.cs:320-322)", () => {
    act(() => {
      useTrafficStore.setState({ ...IDLE_STATE, serverUplinkActive: true, serverDownlinkActive: true });
    });

    const { getByTestId } = render(<MemoryRouter><RailIndicators /></MemoryRouter>);

    expect(getByTestId("traffic-dot-server-uplink").style.backgroundColor).toBe("var(--traffic-tx-active)");
    expect(getByTestId("traffic-dot-server-downlink").style.backgroundColor).toBe("var(--traffic-rx-active)");
  });

  it("labels the server group 온라인 when online and 오프라인 when offline (P6 color-only status fix)", () => {
    act(() => {
      useTrafficStore.setState({ ...IDLE_STATE, serverOnline: true });
    });

    const { getByText, rerender } = render(<MemoryRouter><RailIndicators /></MemoryRouter>);
    expect(getByText("온라인")).toBeInTheDocument();

    act(() => {
      useTrafficStore.setState({ ...IDLE_STATE, serverOnline: false });
    });
    rerender(<MemoryRouter><RailIndicators /></MemoryRouter>);

    expect(getByText("오프라인")).toBeInTheDocument();
  });

  it("labels the four activity dots by channel (수신/송신), not by active state (P6 color-only status fix)", () => {
    const { getAllByText } = render(<MemoryRouter><RailIndicators /></MemoryRouter>);

    expect(getAllByText("수신")).toHaveLength(2);
    expect(getAllByText("송신")).toHaveLength(2);
  });

  it("navigates to Backend Settings with autoRun when the Server dot is clicked", () => {
    const { getByTitle } = render(
      <MemoryRouter>
        <RailIndicators />
      </MemoryRouter>,
    );

    fireEvent.click(getByTitle("서버 연결 테스트"));

    expect(navigateMock).toHaveBeenCalledWith("/settings/backend", { state: { autoRun: true } });
  });

  describe("pulseSerial", () => {
    beforeEach(() => {
      // Fake timers for every test in this block, even ones that never advance them: otherwise a
      // pulse's real 180ms setTimeout can outlive its own test and later flip the store from under
      // an unrelated test's render.
      vi.useFakeTimers();
      act(() => {
        useTrafficStore.setState(IDLE_STATE);
      });
    });

    it("does not light the TX dot when only RX is pulsed", () => {
      act(() => {
        useTrafficStore.getState().pulseSerial("rx");
      });

      const { getByTestId } = render(<MemoryRouter><RailIndicators /></MemoryRouter>);

      expect(getByTestId("traffic-dot-serial-rx").style.backgroundColor).toBe("var(--traffic-rx-active)");
      expect(getByTestId("traffic-dot-serial-tx").style.backgroundColor).toBe("var(--traffic-idle)");
    });

    it("decays RX back to idle after 180ms without affecting TX's own window", () => {
      act(() => {
        useTrafficStore.getState().pulseSerial("rx");
      });
      act(() => {
        vi.advanceTimersByTime(100);
        useTrafficStore.getState().pulseSerial("tx");
      });

      const { getByTestId } = render(<MemoryRouter><RailIndicators /></MemoryRouter>);
      expect(getByTestId("traffic-dot-serial-rx").style.backgroundColor).toBe("var(--traffic-rx-active)");
      expect(getByTestId("traffic-dot-serial-tx").style.backgroundColor).toBe("var(--traffic-tx-active)");

      act(() => {
        vi.advanceTimersByTime(81);
      });

      expect(getByTestId("traffic-dot-serial-rx").style.backgroundColor).toBe("var(--traffic-idle)");
      expect(getByTestId("traffic-dot-serial-tx").style.backgroundColor).toBe("var(--traffic-tx-active)");
    });
  });
});
