import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { ROUTER_FUTURE } from "@/routerFuture";
import { useTrafficStore } from "@/stores/trafficStore";
import { ServerChip } from "./ServerChip";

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

describe("shell — ServerChip", () => {
  afterEach(() => {
    act(() => {
      useTrafficStore.setState(IDLE_STATE);
    });
    navigateMock.mockReset();
  });

  it("labels the chip 오프라인 and colours the dot idle when offline", () => {
    const { getByText, getByTestId } = render(
      <MemoryRouter future={ROUTER_FUTURE}>
        <ServerChip />
      </MemoryRouter>,
    );

    expect(getByText("오프라인")).toBeInTheDocument();
    expect(getByTestId("server-chip-dot").style.backgroundColor).toBe("var(--traffic-idle)");
  });

  it("labels the chip 온라인 and colours the dot with --traffic-online when online", () => {
    act(() => {
      useTrafficStore.setState({ ...IDLE_STATE, serverOnline: true });
    });

    const { getByText, getByTestId } = render(
      <MemoryRouter future={ROUTER_FUTURE}>
        <ServerChip />
      </MemoryRouter>,
    );

    expect(getByText("온라인")).toBeInTheDocument();
    expect(getByTestId("server-chip-dot").style.backgroundColor).toBe("var(--traffic-online)");
  });

  it("navigates to /diagnostics/status with autoRun: true when offline", () => {
    const { getByRole } = render(
      <MemoryRouter future={ROUTER_FUTURE}>
        <ServerChip />
      </MemoryRouter>,
    );

    fireEvent.click(getByRole("button"));

    expect(navigateMock).toHaveBeenCalledWith("/diagnostics/status", { state: { autoRun: true } });
  });

  it("navigates to /diagnostics/status with autoRun: false when online", () => {
    act(() => {
      useTrafficStore.setState({ ...IDLE_STATE, serverOnline: true });
    });

    const { getByRole } = render(
      <MemoryRouter future={ROUTER_FUTURE}>
        <ServerChip />
      </MemoryRouter>,
    );

    fireEvent.click(getByRole("button"));

    expect(navigateMock).toHaveBeenCalledWith("/diagnostics/status", { state: { autoRun: false } });
  });

  it("gives the chip a localized tooltip/aria-label with the live status, matched by the inner dot's title", () => {
    const { getByRole, getByTestId } = render(
      <MemoryRouter future={ROUTER_FUTURE}>
        <ServerChip />
      </MemoryRouter>,
    );

    const button = getByRole("button", { name: "서버 오프라인 — 진단 › 연결 상태 열기" });
    expect(button).toHaveAttribute("title", "서버 오프라인 — 진단 › 연결 상태 열기");
    expect(getByTestId("server-chip-dot")).toHaveAttribute("title", "서버 오프라인 — 진단 › 연결 상태 열기");
  });
});
