import { beforeEach, describe, expect, it, vi } from "vitest";
import { backendConnectionTest, backendConnectionTestCancel } from "@/ipc/backend";
import type { BackendConnectionTestReportDto } from "@/ipc/BackendConnectionTestReportDto";
import type { BackendConnectionTestStepDto } from "@/ipc/BackendConnectionTestStepDto";
import { connectionTestInitialState, useConnectionTestStore } from "./connectionTestStore";

vi.mock("@/ipc/backend", () => ({
  backendGetSettings: vi.fn(),
  backendSaveSettings: vi.fn(),
  backendGetStoreList: vi.fn(),
  backendGetStoreDetail: vi.fn(),
  backendCompare: vi.fn(),
  apiKeyGetPresence: vi.fn(),
  apiKeySet: vi.fn(),
  backendCreateStore: vi.fn(),
  backendUpdateStore: vi.fn(),
  backendCreatePc: vi.fn(),
  backendUpdatePc: vi.fn(),
  backendCreateObject: vi.fn(),
  backendUpdateObject: vi.fn(),
  backendTasksSetAllowed: vi.fn(),
  backendConnectionTest: vi.fn(),
  backendConnectionTestCancel: vi.fn(),
}));

const runTest = vi.mocked(backendConnectionTest);
const cancelTest = vi.mocked(backendConnectionTestCancel);

function step(id: BackendConnectionTestStepDto["id"], overrides: Partial<BackendConnectionTestStepDto> = {}): BackendConnectionTestStepDto {
  return { id, status: "Pass", elapsedMs: 1, code: null, detail: null, ...overrides };
}

function report(overrides: Partial<BackendConnectionTestReportDto> = {}): BackendConnectionTestReportDto {
  return {
    startedAtMs: 0,
    totalMs: 100,
    overall: "Pass",
    targetUrl: "https://example.test",
    scheme: "https",
    host: "example.test",
    port: 443,
    probePath: "/v1/service/stores",
    apiKeyPresent: true,
    bearerPresent: false,
    steps: [step("Config")],
    ...overrides,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("connectionTestStore", () => {
  beforeEach(() => {
    useConnectionTestStore.setState(connectionTestInitialState);
    vi.clearAllMocks();
  });

  it("run() sets running, then stores the report and steps and clears running", async () => {
    const { promise, resolve } = deferred<BackendConnectionTestReportDto>();
    runTest.mockReturnValue(promise);

    const runPromise = useConnectionTestStore.getState().run(null);
    expect(useConnectionTestStore.getState().running).toBe(true);

    const fixture = report({ steps: [step("Config"), step("Dns")] });
    resolve(fixture);
    await runPromise;

    expect(useConnectionTestStore.getState().running).toBe(false);
    expect(useConnectionTestStore.getState().report).toEqual(fixture);
    expect(useConnectionTestStore.getState().steps).toEqual(fixture.steps);
  });

  it("run() rejection stores errorMessage and clears running", async () => {
    runTest.mockRejectedValue(new Error("boom"));

    await useConnectionTestStore.getState().run(null);

    expect(useConnectionTestStore.getState().running).toBe(false);
    expect(useConnectionTestStore.getState().errorMessage).toBe("boom");
    expect(useConnectionTestStore.getState().report).toBeNull();
  });

  it("run() rejection localizes the backend's raw 'already running' error instead of showing it in English", async () => {
    runTest.mockRejectedValue(new Error("Connection test already running."));

    await useConnectionTestStore.getState().run(null);

    expect(useConnectionTestStore.getState().errorMessage).toBe("연결 테스트가 이미 진행 중입니다");
  });

  it("run() is a synchronous no-op while a run is already in progress, so a duplicate trigger never reaches the backend", async () => {
    const { promise, resolve } = deferred<BackendConnectionTestReportDto>();
    runTest.mockReturnValue(promise);

    const first = useConnectionTestStore.getState().run(null);
    const second = useConnectionTestStore.getState().run(null);

    expect(runTest).toHaveBeenCalledTimes(1);

    resolve(report());
    await Promise.all([first, second]);
  });

  it("applyStep replaces a row with the same id only while running", () => {
    useConnectionTestStore.setState({ running: false, steps: [step("Config", { status: "Fail" })] });
    useConnectionTestStore.getState().applyStep(step("Config", { status: "Pass" }));
    expect(useConnectionTestStore.getState().steps[0].status).toBe("Fail");

    useConnectionTestStore.setState({ running: true, steps: [step("Config", { status: "Fail" })] });
    useConnectionTestStore.getState().applyStep(step("Config", { status: "Pass" }));
    expect(useConnectionTestStore.getState().steps).toEqual([step("Config", { status: "Pass" })]);

    useConnectionTestStore.getState().applyStep(step("Dns", { status: "Pass" }));
    expect(useConnectionTestStore.getState().steps.map((s) => s.id)).toEqual(["Config", "Dns"]);
  });

  it("cancel() calls backendConnectionTestCancel and swallows a rejection", async () => {
    cancelTest.mockResolvedValue(true);
    await useConnectionTestStore.getState().cancel();
    expect(cancelTest).toHaveBeenCalledTimes(1);

    cancelTest.mockRejectedValue(new Error("boom"));
    await expect(useConnectionTestStore.getState().cancel()).resolves.toBeUndefined();
  });

  it("reset() restores connectionTestInitialState", () => {
    useConnectionTestStore.setState({ running: true, report: report(), errorMessage: "x" });
    useConnectionTestStore.getState().reset();
    expect(useConnectionTestStore.getState()).toMatchObject(connectionTestInitialState);
  });
});
