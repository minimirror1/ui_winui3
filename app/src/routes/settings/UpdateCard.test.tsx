import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import i18n from "@/i18n";
import { updaterCheckNow, updaterInstallNow, type UpdaterStatus } from "@/ipc/updater";
import { selectUpdateView, updaterInitialState, useUpdaterStore, type UpdateViewKind } from "@/stores/updaterStore";
import { makeUpdaterStatus } from "@/test/fixtures";
import { UpdateCard } from "./UpdateCard";

vi.mock("@/ipc/updater", () => ({
  getUpdaterStatus: vi.fn(),
  onUpdaterStatus: vi.fn(),
  onUpdaterProgress: vi.fn(),
  updaterCheckNow: vi.fn(),
  updaterInstallNow: vi.fn(),
}));

const checkNowMock = vi.mocked(updaterCheckNow);
const installNowMock = vi.mocked(updaterInstallNow);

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

    expect(screen.getAllByText("—")).toHaveLength(2);
    expect(screen.getByText("확인한 적 없음")).toBeInTheDocument();
    expect(headline()).toHaveTextContent("아직 확인하지 않았습니다");
    expect(checkButton()).toBeEnabled();
    expect(installButton()).toBeDisabled();
  });

  it("shows the current version, channel and the last check in the viewer's locale — or 'never'", () => {
    render(<UpdateCard />);

    show({ currentVersion: "1.1.19", channel: "stable", lastCheckAt: "2026-11-10T01:02:03Z", state: "upToDate" });

    expect(screen.getByText("1.1.19")).toBeInTheDocument();
    expect(screen.getByText("stable")).toBeInTheDocument();
    expect(screen.getByText(new Date("2026-11-10T01:02:03Z").toLocaleString("ko"))).toBeInTheDocument();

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

  it("required: a banner, and an install button even with nothing on offer yet", () => {
    render(<UpdateCard />);

    show({ state: "upToDate", required: true });

    expect(screen.getByRole("alert")).toHaveTextContent("필수 업데이트가 있습니다. 지금 설치해 주세요.");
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
  });
});
