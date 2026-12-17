import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import i18n from "@/i18n";
import {
  getUpdateChannel,
  onUpdaterCheckProgress,
  setUpdateChannel,
  updaterCancelCheck,
  updaterCheckNow,
  updaterInstallNow,
  type UpdateChannelStatus,
  type UpdateCheckProgress,
  type UpdaterStatus,
} from "@/ipc/updater";
import { useHelpStore } from "@/stores/helpStore";
import { selectUpdateView, updaterInitialState, useUpdaterStore, type UpdateViewKind } from "@/stores/updaterStore";
import { deferred, makeUpdaterStatus } from "@/test/fixtures";
import { UpdateCard } from "./UpdateCard";

vi.mock("@/ipc/updater", () => ({
  getUpdaterStatus: vi.fn(),
  getUpdateChannel: vi.fn(),
  setUpdateChannel: vi.fn(),
  onUpdaterStatus: vi.fn(),
  onUpdaterProgress: vi.fn(),
  onUpdaterCheckProgress: vi.fn(),
  updaterCancelCheck: vi.fn(),
  updaterCheckNow: vi.fn(),
  updaterInstallNow: vi.fn(),
}));

const checkNowMock = vi.mocked(updaterCheckNow);
const installNowMock = vi.mocked(updaterInstallNow);
const getChannelMock = vi.mocked(getUpdateChannel);
const setChannelMock = vi.mocked(setUpdateChannel);
const onCheckProgressMock = vi.mocked(onUpdaterCheckProgress);
const cancelCheckMock = vi.mocked(updaterCancelCheck);
/** The card's `updater://check-progress` handler, captured from the mocked `listen`. */
let emitCheckProgress: (progress: UpdateCheckProgress) => void;

const OFFER = {
  version: "1.1.20",
  notes: "Release notes",
  force: false,
  kind: "update" as const,
  pubDate: "2026-11-09T00:00:00Z",
};
const TLS_ERROR = {
  endpoint: "https://updates.example.com/acc/stable/latest.json",
  stage: "tls" as const,
  detail: "certificate expired",
  elapsedMs: 123,
};

/** What a `updater://status` event does to the store: the status, and the progress it carries. */
function show(overrides: Partial<UpdaterStatus> = {}) {
  const status = makeUpdaterStatus(overrides);
  act(() => {
    useUpdaterStore.setState({ status, progress: status.progress });
  });
}

const checkButton = () => screen.getByRole("button", { name: "지금 확인" });
const installButton = () => screen.getByRole("button", { name: "지금 설치" });
const headline = () => screen.getByRole("status");
const channelSelect = () => screen.getByRole("combobox", { name: "채널" });

/** Renders the card with `getUpdateChannel` answering `channel`, and waits for it. */
async function renderWithChannel(channel: UpdateChannelStatus) {
  getChannelMock.mockResolvedValue(channel);
  await act(async () => {
    render(<UpdateCard />);
  });
}

/** One status per view kind, with what the card must say and which buttons it must leave on. */
const KINDS: {
  kind: UpdateViewKind;
  status: Partial<UpdaterStatus>;
  headline: string;
  canCheck: boolean;
  canInstall: boolean;
}[] = [
  {
    kind: "notConfigured",
    status: { state: "notConfigured", notConfiguredReason: "noEndpoints" },
    headline: "업데이트 설정 안 됨",
    canCheck: false,
    canInstall: false,
  },
  { kind: "idle", status: { state: "idle" }, headline: "아직 확인하지 않았습니다", canCheck: true, canInstall: false },
  { kind: "checking", status: { state: "checking" }, headline: "확인 중…", canCheck: false, canInstall: false },
  { kind: "upToDate", status: { state: "upToDate" }, headline: "최신 버전입니다", canCheck: true, canInstall: false },
  {
    kind: "available",
    status: { state: "available", available: OFFER },
    headline: "새 버전(1.1.20)을 설치할 수 있습니다",
    canCheck: true,
    canInstall: true,
  },
  {
    kind: "downloading",
    status: { state: "downloading", available: OFFER, progress: { downloaded: 1_048_576, total: 4_194_304 } },
    headline: "다운로드 중…",
    canCheck: false,
    canInstall: false,
  },
  {
    kind: "installing",
    status: { state: "installing", available: OFFER },
    headline: "설치 중…",
    canCheck: false,
    canInstall: false,
  },
  {
    kind: "error",
    status: { state: "error", error: TLS_ERROR },
    headline: "업데이트 실패",
    canCheck: true,
    canInstall: false,
  },
  {
    kind: "required",
    status: { state: "idle", required: true },
    headline: "아직 확인하지 않았습니다",
    canCheck: true,
    canInstall: true,
  },
];

describe("Settings — UpdateCard", () => {
  beforeEach(() => {
    checkNowMock.mockReset();
    installNowMock.mockReset();
    getChannelMock.mockReset();
    setChannelMock.mockReset();
    cancelCheckMock.mockReset();
    onCheckProgressMock.mockReset();
    onCheckProgressMock.mockImplementation((handler) => {
      emitCheckProgress = handler;
      return Promise.resolve(vi.fn());
    });
    // No backend by default: the selector stays off and falls back to `status.channel`.
    getChannelMock.mockRejectedValue(new Error("no tauri backend"));
    useUpdaterStore.setState(updaterInitialState);
  });

  afterEach(async () => {
    await act(async () => {
      await i18n.changeLanguage("ko");
    });
  });

  it("covers all nine view kinds", () => {
    expect(KINDS.map((entry) => entry.kind).sort()).toEqual(
      ["notConfigured", "idle", "checking", "upToDate", "available", "downloading", "installing", "error", "required"].sort(),
    );
    for (const entry of KINDS) {
      expect(selectUpdateView(makeUpdaterStatus(entry.status)), entry.kind).toBe(entry.kind);
    }
  });

  it.each(KINDS)("$kind: says so and leaves the right buttons on", (entry) => {
    render(<UpdateCard />);

    show(entry.status);

    expect(headline()).toHaveTextContent(entry.headline);
    expect(checkButton()).toHaveProperty("disabled", !entry.canCheck);
    expect(installButton()).toHaveProperty("disabled", !entry.canInstall);
  });

  it("before the first status arrives: placeholders, and a check is still allowed", () => {
    render(<UpdateCard />);

    expect(screen.getAllByText("—")).toHaveLength(1);
    expect(screen.getByText("확인한 적 없음")).toBeInTheDocument();
    expect(headline()).toHaveTextContent("아직 확인하지 않았습니다");
    expect(checkButton()).toBeEnabled();
    expect(installButton()).toBeDisabled();
  });

  it("shows the current version, channel and the last check as a 24-hour local date-time — or 'never'", () => {
    render(<UpdateCard />);

    // 10:15 in the viewer's own zone, whatever zone the test runs in.
    const lastCheckAt = new Date(2026, 10, 10, 10, 15, 3).toISOString();
    show({ currentVersion: "1.1.19", channel: "stable", lastCheckAt, state: "upToDate" });

    expect(screen.getByText("1.1.19")).toBeInTheDocument();
    expect(channelSelect()).toHaveValue("stable");
    const lastCheck = screen.getByText("2026. 11. 10. 10:15");
    expect(lastCheck.textContent).not.toMatch(/오전|오후/);

    show({ lastCheckAt: null });
    expect(screen.getByText("확인한 적 없음")).toBeInTheDocument();
  });

  it("notConfigured: explains the reason", () => {
    render(<UpdateCard />);

    show({ state: "notConfigured", notConfiguredReason: "emptyPubkey" });
    expect(screen.getByText("이 빌드에는 업데이트 서명 키가 들어 있지 않습니다.")).toBeInTheDocument();

    show({ state: "notConfigured", notConfiguredReason: "invalidPubkey" });
    expect(screen.getByText("업데이트 서명 키가 올바른 형식이 아닙니다.")).toBeInTheDocument();
  });

  it("a rollback offer says it goes back, not forward", () => {
    render(<UpdateCard />);

    show({ state: "available", available: { ...OFFER, version: "1.1.18", kind: "rollback" } });

    expect(headline()).toHaveTextContent("이전 버전(1.1.18)으로 되돌릴 수 있습니다");
  });

  it("downloading: a progress bar and the byte count", () => {
    render(<UpdateCard />);

    show(KINDS[5].status);
    act(() => {
      useUpdaterStore.setState({ progress: { downloaded: 2_097_152, total: 4_194_304 } });
    });

    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "50");
    expect(screen.getByText("2.0 / 4.0 MB (50%)")).toBeInTheDocument();
  });

  it("downloading with no announced length: an indeterminate bar and the bytes so far", () => {
    render(<UpdateCard />);

    show({ state: "downloading", progress: { downloaded: 3_145_728, total: null } });

    expect(screen.getByRole("progressbar")).not.toHaveAttribute("aria-valuenow");
    expect(screen.getByText("3.0 MB")).toBeInTheDocument();
  });

  it("shows no progress bar outside a download", () => {
    render(<UpdateCard />);

    show({ state: "installing", progress: { downloaded: 4, total: 4 } });

    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
  });

  it("installing: says what the restart is waiting for, and nothing when it is waiting for nothing", () => {
    render(<UpdateCard />);

    show({ state: "installing", waitingFor: ["motionTransfer", "relayUnlock"] });
    expect(
      screen.getByText("다시 시작 보류 중 — 끝나기를 기다리는 작업: 모션 파일 전송, 릴레이 잠금 해제"),
    ).toBeInTheDocument();

    show({ state: "installing", waitingFor: [] });
    expect(screen.queryByText(/다시 시작 보류 중/)).not.toBeInTheDocument();
  });

  it("error: '<stage> — <detail>' with the endpoint and elapsed time underneath", () => {
    render(<UpdateCard />);

    show({ state: "error", error: TLS_ERROR });

    expect(screen.getByRole("alert")).toHaveTextContent("보안 연결(TLS) — certificate expired");
    expect(screen.getByText(`${TLS_ERROR.endpoint} · 123 ms`)).toBeInTheDocument();
  });

  it("error: leaves out an endpoint or elapsed time the updater did not have", () => {
    render(<UpdateCard />);

    show({ state: "error", error: { endpoint: null, stage: "config", detail: "no endpoint to ask", elapsedMs: 0 } });

    expect(screen.getByRole("alert")).toHaveTextContent("업데이트 설정 — no endpoint to ask");
    expect(screen.queryByText(/ ms/)).not.toBeInTheDocument();
  });

  it("error after the update was found: the retry offer stays installable", () => {
    render(<UpdateCard />);

    show({ state: "error", available: OFFER, error: { ...TLS_ERROR, stage: "download", detail: "connection reset" } });

    expect(screen.getByRole("alert")).toHaveTextContent("다운로드 — connection reset");
    expect(installButton()).toBeEnabled();
  });

  it.each<[string, UpdaterStatus["error"]]>([
    ["dns", { endpoint: null, stage: "dns", detail: "d", elapsedMs: 1 }],
    ["tcp", { endpoint: null, stage: "tcp", detail: "d", elapsedMs: 1 }],
    ["tls", { endpoint: null, stage: "tls", detail: "d", elapsedMs: 1 }],
    ["http", { endpoint: null, stage: "http", detail: "d", elapsedMs: 1 }],
    ["manifest", { endpoint: null, stage: "manifest", detail: "d", elapsedMs: 1 }],
    ["signature", { endpoint: null, stage: "signature", detail: "d", elapsedMs: 1 }],
    ["download", { endpoint: null, stage: "download", detail: "d", elapsedMs: 1 }],
    ["install", { endpoint: null, stage: "install", detail: "d", elapsedMs: 1 }],
    ["config", { endpoint: null, stage: "config", detail: "d", elapsedMs: 1 }],
  ])("error stage %s has a Korean label rather than the raw key", (_stage, error) => {
    render(<UpdateCard />);

    show({ state: "error", error });

    expect(screen.getByRole("alert").textContent).toMatch(/^[^_]+ — d$/);
  });

  it.each([
    ["dns", "업데이트-연결"],
    ["signature", "업데이트-서명"],
    ["install", "업데이트-설치"],
    ["config", "업데이트-설정"],
  ] as const)("a %s failure's 오류 해결 보기 opens %s (T-16)", (stage, anchor) => {
    useHelpStore.setState({ topicId: null, anchor: null, requestId: 0 });
    render(<UpdateCard />);

    show({ state: "error", error: { endpoint: null, stage, detail: "d", elapsedMs: 1 } });
    fireEvent.click(screen.getByRole("button", { name: "오류 해결 보기" }));

    expect(useHelpStore.getState()).toMatchObject({ topicId: "troubleshooting", anchor });
  });

  it("not configured links to the update-settings item; an up-to-date card has no link (T-16)", () => {
    useHelpStore.setState({ topicId: null, anchor: null, requestId: 0 });
    render(<UpdateCard />);

    show({ state: "upToDate" });
    expect(screen.queryByRole("button", { name: "오류 해결 보기" })).toBeNull();

    show({ state: "notConfigured", notConfiguredReason: "emptyPubkey" });
    fireEvent.click(screen.getByRole("button", { name: "오류 해결 보기" }));
    expect(useHelpStore.getState()).toMatchObject({ topicId: "troubleshooting", anchor: "업데이트-설정" });
  });

  it("required: a banner, and an install button even with nothing on offer yet", () => {
    render(<UpdateCard />);

    show({ state: "upToDate", required: true });

    expect(screen.getByRole("alert")).toHaveTextContent("필수 업데이트가 있습니다. 지금 설치해 주십시오.");
    expect(installButton()).toBeEnabled();
  });

  it("required: downloading and installing keep priority, so the banner steps aside for the progress", () => {
    render(<UpdateCard />);

    show({ ...KINDS[5].status, required: true });
    expect(screen.queryByText(/필수 업데이트가 있습니다/)).not.toBeInTheDocument();
    expect(screen.getByRole("progressbar")).toBeInTheDocument();

    show({ state: "installing", required: true });
    expect(screen.queryByText(/필수 업데이트가 있습니다/)).not.toBeInTheDocument();
  });

  it("safe mode: a notice with the reason; none otherwise", () => {
    render(<UpdateCard />);

    show({ safeMode: "crashLoop" });
    expect(
      screen.getByText("안전 모드로 실행 중입니다 — 이전 실행이 연속으로 비정상 종료되어 자동으로 들어왔습니다"),
    ).toBeInTheDocument();

    show({ safeMode: "cliFlag" });
    expect(screen.getByText(/--safe-mode 옵션으로 시작했습니다/)).toBeInTheDocument();

    show({ safeMode: null });
    expect(screen.queryByText(/안전 모드/)).not.toBeInTheDocument();
  });

  it("지금 확인 calls the check command; 지금 설치 calls the install command", async () => {
    checkNowMock.mockResolvedValue(makeUpdaterStatus({ state: "available", available: OFFER }));
    installNowMock.mockResolvedValue(makeUpdaterStatus({ state: "downloading", available: OFFER }));
    render(<UpdateCard />);

    await act(async () => {
      fireEvent.click(checkButton());
    });
    expect(checkNowMock).toHaveBeenCalledTimes(1);
    expect(installNowMock).not.toHaveBeenCalled();
    expect(headline()).toHaveTextContent("새 버전(1.1.20)을 설치할 수 있습니다");

    await act(async () => {
      fireEvent.click(installButton());
    });
    expect(installNowMock).toHaveBeenCalledTimes(1);
    expect(headline()).toHaveTextContent("다운로드 중…");
    expect(checkButton()).toBeDisabled();
    expect(installButton()).toBeDisabled();
  });

  it("holds both buttons off while a command is in flight", async () => {
    checkNowMock.mockReturnValue(new Promise(() => {}));
    render(<UpdateCard />);
    show({ state: "available", available: OFFER });

    await act(async () => {
      fireEvent.click(checkButton());
    });

    expect(checkButton()).toBeDisabled();
    expect(installButton()).toBeDisabled();
  });

  it("a failed command shows its message and puts the buttons back", async () => {
    checkNowMock.mockRejectedValue(new Error("endpoint unreachable"));
    render(<UpdateCard />);

    await act(async () => {
      fireEvent.click(checkButton());
    });

    expect(screen.getByRole("alert")).toHaveTextContent("endpoint unreachable");
    expect(headline()).toHaveTextContent("업데이트 실패");
    expect(checkButton()).toBeEnabled();
  });

  it("channel: reads it on mount and shows the channel, its source and the canary warning", async () => {
    await renderWithChannel({ channel: "canary", source: "endpointsFile", envLocked: false });
    show({ state: "upToDate", channel: "canary" });

    expect(getChannelMock).toHaveBeenCalledTimes(1);
    expect(channelSelect()).toHaveValue("canary");
    expect(channelSelect()).toBeEnabled();
    expect(screen.getByText("적용 기준: 이 PC의 채널 설정")).toBeInTheDocument();
    expect(screen.getByText(/정식 배포 전\(pre-release\)/)).toBeInTheDocument();
  });

  it("channel: stable from the default shows no canary warning", async () => {
    await renderWithChannel({ channel: "stable", source: "default", envLocked: false });

    expect(channelSelect()).toHaveValue("stable");
    expect(screen.getByText("적용 기준: 기본값")).toBeInTheDocument();
    expect(screen.queryByText(/pre-release/)).not.toBeInTheDocument();
  });

  it("channel: pinned by ACC_UPDATE_CHANNEL, the selector is off and says why", async () => {
    await renderWithChannel({ channel: "stable", source: "env", envLocked: true });
    show({ state: "upToDate" });

    expect(channelSelect()).toBeDisabled();
    expect(screen.getByText("적용 기준: 환경 변수 ACC_UPDATE_CHANNEL")).toBeInTheDocument();
    expect(screen.getByText(/채널을 stable\(으\)로 고정하고 있어 여기서 바꿀 수 없습니다/)).toBeInTheDocument();
  });

  it("channel: choosing canary calls the set command and shows what Rust answered", async () => {
    await renderWithChannel({ channel: "stable", source: "default", envLocked: false });
    setChannelMock.mockResolvedValue({ channel: "canary", source: "endpointsFile", envLocked: false });

    await act(async () => {
      fireEvent.change(channelSelect(), { target: { value: "canary" } });
    });

    expect(setChannelMock).toHaveBeenCalledWith("canary");
    expect(channelSelect()).toHaveValue("canary");
    expect(screen.getByText("적용 기준: 이 PC의 채널 설정")).toBeInTheDocument();
    expect(screen.getByText(/정식 배포 전\(pre-release\)/)).toBeInTheDocument();
  });

  it("channel: a refused change shows the message and keeps the old channel", async () => {
    await renderWithChannel({ channel: "stable", source: "default", envLocked: false });
    setChannelMock.mockRejectedValue(new Error("An update check or install is running"));

    await act(async () => {
      fireEvent.change(channelSelect(), { target: { value: "canary" } });
    });

    expect(screen.getByRole("alert")).toHaveTextContent("An update check or install is running");
    expect(channelSelect()).toHaveValue("stable");
    expect(channelSelect()).toBeEnabled();
  });

  it.each(["checking", "downloading", "installing"] as const)(
    "channel: off while %s, so a running check cannot overwrite the new endpoints",
    async (state) => {
      await renderWithChannel({ channel: "stable", source: "default", envLocked: false });
      show({ state });

      expect(channelSelect()).toBeDisabled();
    },
  );

  it("channel: off until it has been read, showing the status' channel meanwhile", () => {
    render(<UpdateCard />);
    show({ channel: "canary" });

    expect(channelSelect()).toBeDisabled();
    expect(channelSelect()).toHaveValue("canary");
    expect(screen.queryByText(/적용 기준/)).not.toBeInTheDocument();
  });

  it("renders in English too", async () => {
    await act(async () => {
      await i18n.changeLanguage("en");
    });
    render(<UpdateCard />);

    show({ state: "available", available: OFFER, lastCheckAt: null });

    expect(screen.getByRole("heading", { name: "Updates" })).toBeInTheDocument();
    expect(headline()).toHaveTextContent("Version 1.1.20 is ready to install");
    expect(screen.getByText("Never checked")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Check now" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Install now" })).toBeEnabled();
    expect(screen.getByRole("option", { name: "Canary" })).toBeInTheDocument();
  });
});

describe("Settings — UpdateCard check progress", () => {
  const step = (overrides: Partial<UpdateCheckProgress> = {}): UpdateCheckProgress => ({
    phase: "contacting",
    host: "updates.example.com",
    index: 1,
    total: 3,
    failedStage: null,
    elapsedMs: 0,
    timeoutMs: 20_000,
    ...overrides,
  });
  const progressPanel = () => screen.queryByTestId("update-check-progress");
  const cancelButton = () => screen.queryByRole("button", { name: "취소" });
  /** A `updater://check-progress` event, through the store as Rust's would arrive. */
  const emit = (progress: UpdateCheckProgress) => act(() => emitCheckProgress(progress));

  beforeEach(() => {
    vi.useFakeTimers();
    checkNowMock.mockReset();
    cancelCheckMock.mockReset();
    getChannelMock.mockReset();
    getChannelMock.mockRejectedValue(new Error("no tauri backend"));
    onCheckProgressMock.mockReset();
    onCheckProgressMock.mockImplementation((handler) => {
      emitCheckProgress = handler;
      return Promise.resolve(vi.fn());
    });
    useUpdaterStore.setState(updaterInitialState);
  });

  afterEach(async () => {
    vi.useRealTimers();
    await act(async () => {
      await i18n.changeLanguage("ko");
    });
  });

  it("no progress, spinner or cancel button outside a check", () => {
    render(<UpdateCard />);
    show({ state: "upToDate" });

    expect(progressPanel()).not.toBeInTheDocument();
    expect(cancelButton()).not.toBeInTheDocument();
  });

  it("while checking: spinner, stage, host and the seconds waited, counting up", () => {
    const { container } = render(<UpdateCard />);
    show({ state: "checking" });

    expect(progressPanel()).toHaveTextContent("업데이트 서버에 연결을 준비하는 중…");
    expect(container.querySelector("svg.animate-spin")).not.toBeNull();
    expect(cancelButton()).toBeEnabled();

    emit(step());
    expect(progressPanel()).toHaveTextContent("업데이트 서버에 연결하는 중… (1/3)");
    expect(screen.getByText("연결 대상: updates.example.com")).toBeInTheDocument();
    expect(screen.getByText("응답 대기 0초")).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(3_000);
    });
    expect(screen.getByText("응답 대기 3초")).toBeInTheDocument();
    expect(screen.queryByText(/서버 응답이 느립니다/)).not.toBeInTheDocument();
  });

  it("after 5 s on one endpoint: says the server is slow and when a request gives up", () => {
    render(<UpdateCard />);
    show({ state: "checking" });
    emit(step({ timeoutMs: 20_000 }));

    act(() => {
      vi.advanceTimersByTime(5_000);
    });

    expect(screen.getByText("응답 대기 5초")).toBeInTheDocument();
    expect(
      screen.getByText(
        "서버 응답이 느립니다. 요청마다 최대 20초까지 기다린 뒤 다음 서버를 시도하거나 실패로 표시합니다.",
      ),
    ).toBeInTheDocument();
  });

  it("a failed endpoint, then the fallback: names both and restarts the wait", () => {
    render(<UpdateCard />);
    show({ state: "checking" });
    emit(step());
    act(() => {
      vi.advanceTimersByTime(20_000);
    });

    emit(step({ phase: "attemptFailed", failedStage: "tcp" }));
    expect(progressPanel()).toHaveTextContent("서버 1/3 응답 실패: 서버 연결(TCP)");

    emit(step({ phase: "fallback", index: 2, host: "mirror.example.com:8443" }));
    expect(progressPanel()).toHaveTextContent("대체 서버 시도 중 (2/3)");
    expect(screen.getByText("연결 대상: mirror.example.com:8443")).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(screen.getByText("응답 대기 1초")).toBeInTheDocument();
    expect(screen.queryByText(/서버 응답이 느립니다/)).not.toBeInTheDocument();

    emit(step({ phase: "verifying", index: 2 }));
    expect(progressPanel()).toHaveTextContent("업데이트 정보와 서명을 확인하는 중…");
    emit(step({ phase: "done", index: 2 }));
    expect(progressPanel()).toHaveTextContent("확인 완료 — 결과를 정리하는 중…");
  });

  it("speaks English too", async () => {
    await act(async () => {
      await i18n.changeLanguage("en");
    });
    render(<UpdateCard />);
    show({ state: "checking" });
    emit(step({ phase: "fallback", index: 2 }));
    act(() => {
      vi.advanceTimersByTime(6_000);
    });

    expect(progressPanel()).toHaveTextContent("Trying a fallback server (2/3)");
    expect(screen.getByText("Contacting: updates.example.com")).toBeInTheDocument();
    expect(screen.getByText("Waiting for a reply: 6 s")).toBeInTheDocument();
    expect(screen.getByText(/Each request gives up after 20 s/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
  });

  it("취소: back to idle with no error, and the channel selector is usable again", async () => {
    const answer = deferred<UpdaterStatus>();
    checkNowMock.mockReturnValue(answer.promise);
    // Rust on a cancel: an idle status event, then the pending check's answer.
    cancelCheckMock.mockImplementation(() => {
      show({ state: "idle" });
      answer.resolve(makeUpdaterStatus({ state: "idle" }));
      return Promise.resolve(true);
    });
    await renderWithChannel({ channel: "stable", source: "default", envLocked: false });

    await act(async () => {
      fireEvent.click(checkButton());
    });
    show({ state: "checking" });
    emit(step());
    expect(channelSelect()).toBeDisabled();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "취소" }));
    });

    expect(cancelCheckMock).toHaveBeenCalledTimes(1);
    expect(headline()).toHaveTextContent("아직 확인하지 않았습니다");
    expect(progressPanel()).not.toBeInTheDocument();
    expect(cancelButton()).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(channelSelect()).toBeEnabled();
    expect(checkButton()).toBeEnabled();
  });
});
