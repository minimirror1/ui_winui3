import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { ServerMonitorPage } from "./ServerMonitorPage";
import { useServerMonitorStore } from "@/stores/serverMonitorStore";
import { connectionTestInitialState, useConnectionTestStore } from "@/stores/connectionTestStore";
import type { BackendTrafficBatchDto } from "@/ipc/BackendTrafficBatchDto";

function renderPage() {
  return render(
    <MemoryRouter>
      <ServerMonitorPage />
    </MemoryRouter>,
  );
}

const trafficBackendSnapshot = vi.fn();
const trafficBackendClearCounts = vi.fn();
const trafficBackendDemoRecord = vi.fn();
const writeText = vi.fn();

vi.mock("@/ipc/serverMonitor", () => ({
  trafficBackendSnapshot: (...args: unknown[]) => trafficBackendSnapshot(...args),
  trafficBackendClearCounts: (...args: unknown[]) => trafficBackendClearCounts(...args),
  trafficBackendDemoRecord: (...args: unknown[]) => trafficBackendDemoRecord(...args),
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
    trafficBackendDemoRecord.mockReset().mockResolvedValue(undefined);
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

  it("never renders connection-test rows, even when the store has steps, and links to 매장·서버 설정 instead", async () => {
    useConnectionTestStore.setState({
      steps: [{ id: "Config", status: "Pass", elapsedMs: 0, code: null, detail: "https robot-monitor-api.innergm.com:443" }],
    });

    renderPage();
    await flushIpc();

    expect(screen.queryByTestId("connection-test-row-Config")).not.toBeInTheDocument();
    expect(screen.queryByText("대기")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "서버 연결 테스트 열기 (매장·서버 설정)" })).toHaveAttribute(
      "href",
      "/settings/backend",
    );
  });

  it("hydrates on mount and shows the empty state", async () => {
    renderPage();
    await flushIpc();

    expect(trafficBackendSnapshot).toHaveBeenCalledTimes(1);
    expect(screen.getByText("기록된 백엔드 트래픽이 없습니다.")).toBeInTheDocument();
    expect(screen.getByText("오프라인")).toBeInTheDocument();
    // Server URL / last success / last failure / latest error all fall back to "-".
    expect(screen.getAllByText("-")).toHaveLength(4);
  });

  it("renders a hydrated snapshot's status, counts and traffic row", async () => {
    trafficBackendSnapshot.mockResolvedValue(BATCH);

    renderPage();
    await flushIpc();

    expect(screen.getByText("https://example.invalid")).toBeInTheDocument();
    expect(screen.getByText("온라인")).toBeInTheDocument();
    expect(screen.getByText("2026-05-11 10:00:00")).toBeInTheDocument();
    expect(screen.getByText("10:00:00.123")).toBeInTheDocument();
    expect(screen.getByText("/v1/service/stores")).toBeInTheDocument();
    expect(screen.getByText("25 ms")).toBeInTheDocument();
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

  it("데모 트래픽 추가 is behind 고급 and calls trafficBackendDemoRecord", async () => {
    renderPage();
    await flushIpc();

    expect(screen.queryByRole("button", { name: "데모 트래픽 추가" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "고급" }));

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "데모 트래픽 추가" }));
    });

    expect(trafficBackendDemoRecord).toHaveBeenCalledTimes(1);
  });
});
