import { StrictMode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { ROUTER_FUTURE } from "@/routerFuture";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { save } from "@tauri-apps/plugin-dialog";
import { backendConnectionTest } from "@/ipc/backend";
import { trafficExportLog } from "@/ipc/diagnostics";
import type { BackendConnectionTestReportDto } from "@/ipc/BackendConnectionTestReportDto";
import { backendSettingsInitialState, useBackendSettingsStore } from "@/stores/backendSettingsStore";
import { connectionTestInitialState, useConnectionTestStore } from "@/stores/connectionTestStore";
import { useHelpStore } from "@/stores/helpStore";
import { useToastStore } from "@/stores/toastStore";
import { deferred } from "@/test/fixtures";
import { formatConnectionTestLog } from "./connectionTestFormat";
import { ConnectionTestSection } from "./ConnectionTestSection";
import i18n from "@/i18n/index";

function renderSection() {
  return render(
    <MemoryRouter future={ROUTER_FUTURE}>
      <ConnectionTestSection />
    </MemoryRouter>,
  );
}

function renderSectionWithState(state: Record<string, unknown> | null) {
  return render(
    <MemoryRouter future={ROUTER_FUTURE} initialEntries={[{ pathname: "/diagnostics/status", state }]}>
      <ConnectionTestSection />
    </MemoryRouter>,
  );
}

/** `StrictMode` makes React double-invoke effects in dev — this is what actually reproduces the
 * rail dot's double-trigger bug, as opposed to just calling the effect function twice by hand. */
function renderSectionWithStateStrict(state: Record<string, unknown> | null) {
  return render(
    <StrictMode>
      <MemoryRouter future={ROUTER_FUTURE} initialEntries={[{ pathname: "/diagnostics/status", state }]}>
        <ConnectionTestSection />
      </MemoryRouter>
    </StrictMode>,
  );
}

const navigateMock = vi.fn();
vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router-dom")>();
  return { ...actual, useNavigate: () => navigateMock };
});

vi.mock("@/ipc/backend");

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn().mockResolvedValue(() => {}),
}));

vi.mock("@tauri-apps/plugin-clipboard-manager", () => ({
  writeText: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-dialog", () => ({
  save: vi.fn(),
}));

vi.mock("@/ipc/diagnostics", () => ({
  trafficExportLog: vi.fn(),
}));

const runTest = vi.mocked(backendConnectionTest);
const writeTextMock = vi.mocked(writeText);
const saveMock = vi.mocked(save);
const trafficExportLogMock = vi.mocked(trafficExportLog);

const FAILED_REPORT: BackendConnectionTestReportDto = {
  startedAtMs: 0,
  totalMs: 214,
  overall: "Fail",
  targetUrl: "https://robot-monitor-api.innergm.com",
  scheme: "https",
  host: "robot-monitor-api.innergm.com",
  port: 443,
  probePath: "/v1/service/stores",
  apiKeyPresent: true,
  bearerPresent: false,
  steps: [
    { id: "Config", status: "Pass", elapsedMs: 0, code: null, detail: "https robot-monitor-api.innergm.com:443" },
    { id: "Dns", status: "Pass", elapsedMs: 12, code: null, detail: "203.0.113.4" },
    { id: "Tcp", status: "Pass", elapsedMs: 31, code: null, detail: "203.0.113.4:443 (31 ms)" },
    { id: "Tls", status: "Pass", elapsedMs: 85, code: null, detail: null },
    { id: "Http", status: "Pass", elapsedMs: 85, code: null, detail: "HTTP 401 (85 ms)" },
    { id: "Latency", status: "Pass", elapsedMs: 85, code: null, detail: "tcp 31 ms · http 85 ms" },
    { id: "Auth", status: "Fail", elapsedMs: 85, code: "AuthRejected", detail: "HTTP 401" },
    { id: "Endpoint", status: "Skip", elapsedMs: null, code: "Skipped", detail: null },
    { id: "Clock", status: "Pass", elapsedMs: null, code: null, detail: "skew +1 s" },
    { id: "Sync", status: "Skip", elapsedMs: null, code: "NoApiKey", detail: null },
  ],
};

describe("ConnectionTestSection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useBackendSettingsStore.setState({
      ...backendSettingsInitialState,
      baseUrl: "https://robot-monitor-api.innergm.com",
      bearerToken: "draft-bearer",
      apiKeyPresent: true,
    });
    useConnectionTestStore.setState(connectionTestInitialState);
    useToastStore.setState({ toasts: [] });
  });

  it("calls backendConnectionTest with the form's draft baseUrl/bearerToken", async () => {
    runTest.mockResolvedValue(FAILED_REPORT);
    renderSection();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "연결 테스트" }));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(runTest).toHaveBeenCalledWith({
      baseUrl: "https://robot-monitor-api.innergm.com",
      bearerToken: "draft-bearer",
    });
  });

  it("shows Testing…/Cancel and ten pending rows while running", async () => {
    const { promise, resolve } = deferred<BackendConnectionTestReportDto>();
    runTest.mockReturnValue(promise);
    renderSection();

    fireEvent.click(screen.getByRole("button", { name: "연결 테스트" }));
    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.getByRole("button", { name: "테스트 중…" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "취소" })).toBeInTheDocument();
    expect(screen.getAllByText("대기")).toHaveLength(10);

    await act(async () => {
      resolve(FAILED_REPORT);
      await Promise.resolve();
    });
  });

  it("renders the Auth row as Fail with its Korean cause/hint and 85 ms once the report resolves", async () => {
    runTest.mockResolvedValue(FAILED_REPORT);
    renderSection();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "연결 테스트" }));
      await Promise.resolve();
      await Promise.resolve();
    });

    const authRow = screen.getByTestId("connection-test-row-Auth");
    expect(authRow).toHaveAttribute("data-status", "Fail");
    expect(authRow.textContent).toContain("85 ms");
    expect(authRow.textContent).toContain("API 키가 거부됐어요 (HTTP 401)");
    expect(authRow.textContent).toContain(
      "X-API-Key를 다시 설정하세요. 키가 만료됐거나 다른 서버의 키일 수 있어요",
    );
    expect(screen.getByText(/서버 연결 실패/)).toBeInTheDocument();
  });

  it("copies the diagnostic log and toasts once copied", async () => {
    runTest.mockResolvedValue(FAILED_REPORT);
    writeTextMock.mockResolvedValue(undefined);
    renderSection();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "연결 테스트" }));
      await Promise.resolve();
      await Promise.resolve();
    });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "진단 로그 복사" }));
      await Promise.resolve();
    });

    const expectedLog = formatConnectionTestLog(FAILED_REPORT, i18n.getFixedT("ko"));
    expect(writeTextMock).toHaveBeenCalledWith(expectedLog);
    expect(useToastStore.getState().toasts.map((toast) => toast.message)).toContain(
      "진단 로그를 복사했어요",
    );
  });

  it("shows the no-API-key notice when apiKeyPresent is false", () => {
    useBackendSettingsStore.setState({ ...backendSettingsInitialState, apiKeyPresent: false });
    renderSection();

    expect(
      screen.getByText("API 키가 없어 인증 단계는 건너뛰어요. 서버 도달 여부만 확인해요."),
    ).toBeInTheDocument();
  });

  it("does not leave an unhandled rejection when saving the log fails", async () => {
    runTest.mockResolvedValue(FAILED_REPORT);
    saveMock.mockResolvedValue("/tmp/server-connection-test.txt");
    trafficExportLogMock.mockRejectedValue(new Error("disk full"));
    renderSection();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "연결 테스트" }));
      await Promise.resolve();
      await Promise.resolve();
    });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "진단 로그 저장" }));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(trafficExportLogMock).toHaveBeenCalledWith(
      "/tmp/server-connection-test.txt",
      formatConnectionTestLog(FAILED_REPORT, i18n.getFixedT("ko")),
    );
  });

  it("does not auto-run on a plain mount with no location.state", async () => {
    renderSectionWithState(null);

    await act(async () => {
      await Promise.resolve();
    });

    expect(runTest).not.toHaveBeenCalled();
    expect(navigateMock).not.toHaveBeenCalled();
  });

  it("does not auto-run again on a fresh mount after the autoRun flag was already consumed", async () => {
    runTest.mockResolvedValue(FAILED_REPORT);
    const { unmount } = renderSectionWithState({ autoRun: true });

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(runTest).toHaveBeenCalledTimes(1);
    unmount();

    // Simulates the real app: `navigate(..., { replace: true, state: null })` already rewrote
    // this route's history entry, so re-entering it (tab switch, Back, sidebar) mounts fresh with
    // `state: null` instead of the original `{ autoRun: true }`.
    renderSectionWithState(null);
    await act(async () => {
      await Promise.resolve();
    });

    expect(runTest).toHaveBeenCalledTimes(1);
  });

  it("auto-runs once from the rail's Server dot's location.state.autoRun, then clears the state", async () => {
    runTest.mockResolvedValue(FAILED_REPORT);
    renderSectionWithState({ autoRun: true });

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(runTest).toHaveBeenCalledWith({
      baseUrl: "https://robot-monitor-api.innergm.com",
      bearerToken: "draft-bearer",
    });
    expect(navigateMock).toHaveBeenCalledWith("/diagnostics/status", { replace: true, state: null });
  });

  it("does not start a second run when autoRun fires while a test is already running, but still clears the state", async () => {
    useConnectionTestStore.setState({ ...connectionTestInitialState, running: true });
    renderSectionWithState({ autoRun: true });

    await act(async () => {
      await Promise.resolve();
    });

    expect(runTest).not.toHaveBeenCalled();
    expect(navigateMock).toHaveBeenCalledWith("/diagnostics/status", { replace: true, state: null });
  });

  it("autoRun under StrictMode's double effect invocation still only calls runTest once", async () => {
    runTest.mockResolvedValue(FAILED_REPORT);
    renderSectionWithStateStrict({ autoRun: true });

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(runTest).toHaveBeenCalledTimes(1);
  });

  it("shows '테스트가 취소됐어요' when the overall result is Cancelled", async () => {
    runTest.mockResolvedValue({ ...FAILED_REPORT, overall: "Cancelled" });
    renderSection();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "연결 테스트" }));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByText("테스트가 취소됐어요")).toBeInTheDocument();
  });

  it("normalizes a GTK-duplicated '.txt.txt' save path to a single '.txt' before exporting", async () => {
    runTest.mockResolvedValue(FAILED_REPORT);
    saveMock.mockResolvedValue("/tmp/server-connection-test.txt.txt");
    renderSection();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "연결 테스트" }));
      await Promise.resolve();
      await Promise.resolve();
    });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "진단 로그 저장" }));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(trafficExportLogMock).toHaveBeenCalledWith(
      "/tmp/server-connection-test.txt",
      formatConnectionTestLog(FAILED_REPORT, i18n.getFixedT("ko")),
    );
  });

  it("never renders a query string for the target URL", async () => {
    runTest.mockResolvedValue(FAILED_REPORT);
    renderSection();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "연결 테스트" }));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(document.body.textContent).not.toContain("?");
  });

  describe("오류 해결 보기 (T-16)", () => {
    const WARN_AND_FAIL: BackendConnectionTestReportDto = {
      ...FAILED_REPORT,
      steps: FAILED_REPORT.steps.map((step) =>
        step.id === "Latency" ? { ...step, status: "Warn", code: "SlowLatency" } : step,
      ),
    };

    beforeEach(() => {
      useHelpStore.setState({ topicId: null, anchor: null, requestId: 0 });
      useConnectionTestStore.setState({ ...connectionTestInitialState, report: WARN_AND_FAIL, steps: WARN_AND_FAIL.steps });
    });

    function linkIn(row: HTMLElement) {
      return within(row).getByRole("button", { name: "오류 해결 보기" });
    }

    it("a Fail row opens its code's item, a Warn row its step's item", () => {
      renderSection();

      fireEvent.click(linkIn(screen.getByTestId("connection-test-row-Auth")));
      expect(useHelpStore.getState()).toMatchObject({ topicId: "troubleshooting", anchor: "서버-인증" });

      fireEvent.click(linkIn(screen.getByTestId("connection-test-row-Latency")));
      expect(useHelpStore.getState()).toMatchObject({ topicId: "troubleshooting", anchor: "서버-지연" });
    });

    it("shows no link on Pass or Skip rows", () => {
      renderSection();
      for (const id of ["Config", "Dns", "Endpoint", "Sync"]) {
        expect(within(screen.getByTestId(`connection-test-row-${id}`)).queryByRole("button", { name: "오류 해결 보기" })).toBeNull();
      }
    });

    it("the overall Fail line links to the first failing step", () => {
      renderSection();
      const overall = screen.getByText(/서버 연결 실패/);
      fireEvent.click(within(overall).getByRole("button", { name: "오류 해결 보기" }));
      expect(useHelpStore.getState()).toMatchObject({ topicId: "troubleshooting", anchor: "서버-인증" });
    });

    it("a passing run has no link anywhere", () => {
      const passed: BackendConnectionTestReportDto = {
        ...FAILED_REPORT,
        overall: "Pass",
        steps: FAILED_REPORT.steps.map((step) => ({ ...step, status: "Pass", code: null })),
      };
      useConnectionTestStore.setState({ ...connectionTestInitialState, report: passed, steps: passed.steps });
      renderSection();
      expect(screen.queryByRole("button", { name: "오류 해결 보기" })).toBeNull();
    });
  });
});
