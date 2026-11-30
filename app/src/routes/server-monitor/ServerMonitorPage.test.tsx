import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { ROUTER_FUTURE } from "@/routerFuture";
import { ServerMonitorPage } from "./ServerMonitorPage";
import { useServerMonitorStore } from "@/stores/serverMonitorStore";
import { connectionTestInitialState, useConnectionTestStore } from "@/stores/connectionTestStore";
import type { BackendTrafficBatchDto } from "@/ipc/BackendTrafficBatchDto";

function renderPage() {
  return render(
    <MemoryRouter future={ROUTER_FUTURE}>
      <ServerMonitorPage />
    </MemoryRouter>,
  );
}

const trafficBackendSnapshot = vi.fn();
const trafficBackendClearCounts = vi.fn();
const writeText = vi.fn();

vi.mock("@/ipc/serverMonitor", () => ({
  trafficBackendSnapshot: (...args: unknown[]) => trafficBackendSnapshot(...args),
  trafficBackendClearCounts: (...args: unknown[]) => trafficBackendClearCounts(...args),
}));

vi.mock("@tauri-apps/plugin-clipboard-manager", () => ({
  writeText: (...args: unknown[]) => writeText(...args),
}));

/** Flushes the rejected snapshot/listen IPC calls (no Tauri backend in tests). */
async function flushIpc() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

const EMPTY_SNAPSHOT: BackendTrafficBatchDto = {
  status: {
    serverUrl: "",
    isServerOnline: false,
    isUplinkActive: false,
    isDownlinkActive: false,
    lastSuccessAt: null,
    lastFailureAt: null,
    lastErrorMessage: null,
  },
  counts: { requestCount: 0, responseCount: 0, errorCount: 0, totalCount: 0 },
  entries: [],
};

const BATCH: BackendTrafficBatchDto = {
  status: {
    serverUrl: "https://example.invalid",
    isServerOnline: true,
    isUplinkActive: false,
    isDownlinkActive: false,
    lastSuccessAt: new Date(2026, 4, 11, 10, 0, 0).getTime(),
    lastFailureAt: null,
    lastErrorMessage: null,
  },
  counts: { requestCount: 1, responseCount: 1, errorCount: 0, totalCount: 2 },
  entries: [
    {
      timestampMs: new Date(2026, 4, 11, 10, 0, 0, 123).getTime(),
      phase: "Response",
      method: "GET",
      path: "/v1/service/stores",
      statusCode: 200,
      durationMs: 25,
      message: "OK",
    },
  ],
};

describe("ServerMonitorPage", () => {
  beforeEach(() => {
    // `@tanstack/react-virtual` measures the scroll container with `offsetWidth`/`offsetHeight`,
    // which jsdom always reports as 0 — so without this the window it computes is empty.
    Object.defineProperty(HTMLElement.prototype, "offsetWidth", {
      configurable: true,
      value: 800,
    });
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
      configurable: true,
      value: 360,
    });
    trafficBackendSnapshot.mockReset().mockResolvedValue(EMPTY_SNAPSHOT);
    trafficBackendClearCounts.mockReset().mockResolvedValue({
      requestCount: 0,
      responseCount: 0,
      errorCount: 0,
      totalCount: 0,
    });
    writeText.mockReset().mockResolvedValue(undefined);
    useServerMonitorStore.getState().reset();
    useConnectionTestStore.setState(connectionTestInitialState);
  });

  afterEach(() => {
    Reflect.deleteProperty(HTMLElement.prototype, "offsetWidth");
    Reflect.deleteProperty(HTMLElement.prototype, "offsetHeight");
    useServerMonitorStore.getState().reset();
    useConnectionTestStore.setState(connectionTestInitialState);
  });

  it("never renders connection-test rows, even when the store has steps, and links to 연결 상태 instead", async () => {
    useConnectionTestStore.setState({
      steps: [{ id: "Config", status: "Pass", elapsedMs: 0, code: null, detail: "https robot-monitor-api.innergm.com:443" }],
    });

    renderPage();
    await flushIpc();

    expect(screen.queryByTestId("connection-test-row-Config")).not.toBeInTheDocument();
    expect(screen.queryByText("대기")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "연결 상태에서 서버 연결 테스트 열기" })).toHaveAttribute(
      "href",
      "/diagnostics/status",
    );
  });

  it("hydrates on mount and shows the empty state", async () => {
    renderPage();
    await flushIpc();

    expect(trafficBackendSnapshot).toHaveBeenCalledTimes(1);
    expect(screen.getByText("기록된 백엔드 트래픽이 없어요.")).toBeInTheDocument();
  });

  it("renders a hydrated snapshot's counts and traffic row", async () => {
    trafficBackendSnapshot.mockResolvedValue(BATCH);

    renderPage();
    await flushIpc();

    expect(screen.getByText("10:00:00.123")).toBeInTheDocument();
    expect(screen.getByText("/v1/service/stores")).toBeInTheDocument();
    expect(screen.getByText("25 ms")).toBeInTheDocument();
  });

  it("shows a friendly message for a failed response, with the raw body in a tooltip", async () => {
    trafficBackendSnapshot.mockResolvedValue({
      ...EMPTY_SNAPSHOT,
      counts: { requestCount: 0, responseCount: 1, errorCount: 0, totalCount: 1 },
      entries: [
        {
          timestampMs: new Date(2026, 4, 11, 10, 0, 0, 123).getTime(),
          phase: "Response",
          method: "GET",
          path: "/v1/service/stores",
          statusCode: 401,
          durationMs: 8,
          message: '{"errorCode":"UNAUTHORIZED","message":"missing bearer token"}',
        },
      ],
    });

    renderPage();
    await flushIpc();

    const friendly = screen.getByText("인증에 실패했어요. API 키 또는 Bearer 토큰을 확인하세요.");
    expect(friendly).toBeInTheDocument();
    expect(friendly).toHaveAttribute(
      "title",
      '{"errorCode":"UNAUTHORIZED","message":"missing bearer token"}',
    );
    expect(screen.queryByText(/errorCode/)).not.toBeInTheDocument();
  });

  it("translates the 단계 (phase) cell instead of showing the raw wire value", async () => {
    trafficBackendSnapshot.mockResolvedValue(BATCH);

    renderPage();
    await flushIpc();

    // "응답" also labels the response count card, so the row's own instance is the second match.
    expect(screen.getAllByText("응답")).toHaveLength(2);
    expect(screen.queryByText("Response")).not.toBeInTheDocument();
  });

  it("clear counts resets the counters but keeps the traffic row", async () => {
    trafficBackendSnapshot.mockResolvedValue(BATCH);
    renderPage();
    await flushIpc();

    fireEvent.click(screen.getByRole("button", { name: "카운터 초기화" }));
    await flushIpc();

    expect(trafficBackendClearCounts).toHaveBeenCalledTimes(1);
    expect(screen.getByText("/v1/service/stores")).toBeInTheDocument();
  });

  it("copy all puts the TSV text on the clipboard", async () => {
    trafficBackendSnapshot.mockResolvedValue(BATCH);
    renderPage();
    await flushIpc();

    fireEvent.click(screen.getByRole("button", { name: "전체 복사" }));

    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText.mock.calls[0][0]).toContain(
      "Time\tPhase\tMethod\tPath\tStatus\tDuration\tMessage",
    );
    expect(writeText.mock.calls[0][0]).toContain("/v1/service/stores");
  });

  it("copy selected is disabled until a row is selected, then copies only that row", async () => {
    trafficBackendSnapshot.mockResolvedValue(BATCH);
    renderPage();
    await flushIpc();

    expect(screen.getByRole("button", { name: "선택 복사" })).toBeDisabled();

    fireEvent.click(screen.getByText("/v1/service/stores"));
    fireEvent.click(screen.getByRole("button", { name: "선택 복사" }));

    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText.mock.calls[0][0]).toContain("/v1/service/stores");
  });

  it("has no page heading of its own: a counters card and a traffic card (t19-c10b)", async () => {
    renderPage();
    await flushIpc();

    expect(screen.queryByRole("heading", { level: 1 })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "트래픽 카운터" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "최근 백엔드 트래픽" })).toBeInTheDocument();
    const exportGroup = screen.getByRole("group", { name: "내보내기" });
    for (const name of ["전체 복사", "선택 복사", "저장"]) {
      expect(exportGroup).toContainElement(screen.getByRole("button", { name }));
    }
    expect(screen.getByText("소요 시간")).toHaveClass("whitespace-nowrap", "text-right");
  });

  it("colours the error tile only while errors are above zero, and only non-2xx status codes", async () => {
    trafficBackendSnapshot.mockResolvedValue({
      ...BATCH,
      counts: { requestCount: 2, responseCount: 2, errorCount: 1, totalCount: 4 },
      entries: [
        ...BATCH.entries,
        { ...BATCH.entries[0], path: "/v1/fail", statusCode: 503, message: "down" },
      ],
    });
    renderPage();
    await flushIpc();

    const tileValue = (label: string) => screen.getByText(label, { selector: "p" }).nextElementSibling;
    expect(tileValue("오류")).toHaveTextContent("1");
    expect(tileValue("오류")).toHaveClass("text-[var(--conn-critical)]");
    expect(tileValue("요청")).not.toHaveClass("text-[var(--conn-critical)]");
    expect(screen.getByText("503")).toHaveClass("text-[var(--conn-critical)]");
    expect(screen.getByText("200")).not.toHaveClass("text-[var(--conn-critical)]");
  });

  it("leaves a zero error count uncoloured", async () => {
    renderPage();
    await flushIpc();
    const value = screen.getByText("오류", { selector: "p" }).nextElementSibling;
    expect(value).toHaveTextContent("0");
    expect(value).not.toHaveClass("text-[var(--conn-critical)]");
  });
});
