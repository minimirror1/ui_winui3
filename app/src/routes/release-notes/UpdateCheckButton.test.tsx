import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { updaterCheckNow, updaterInstallNow, type UpdateState } from "@/ipc/updater";
import { updaterInitialState, useUpdaterStore } from "@/stores/updaterStore";
import { makeUpdaterStatus } from "@/test/fixtures";
import { UpdateCheckButton } from "./UpdateCheckButton";

vi.mock("@/ipc/updater", () => ({
  getUpdaterStatus: vi.fn(),
  onUpdaterStatus: vi.fn(),
  onUpdaterProgress: vi.fn(),
  updaterCheckNow: vi.fn(),
  updaterInstallNow: vi.fn(),
}));

const checkNowMock = vi.mocked(updaterCheckNow);
const installNowMock = vi.mocked(updaterInstallNow);

const OFFER = { version: "1.1.18", notes: null, force: false, kind: "update" as const, pubDate: null };

/** Flushes the settled command promise. */
async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

function show(overrides: Parameters<typeof makeUpdaterStatus>[0]) {
  act(() => {
    useUpdaterStore.setState({ status: makeUpdaterStatus(overrides) });
  });
}

describe("UpdateCheckButton", () => {
  beforeEach(() => {
    checkNowMock.mockReset();
    installNowMock.mockReset();
    useUpdaterStore.setState(updaterInitialState);
  });

  it("starts as a check button that asks Rust to check, then reports up to date", async () => {
    checkNowMock.mockResolvedValue(makeUpdaterStatus({ state: "upToDate" }));
    render(<UpdateCheckButton />);

    fireEvent.click(screen.getByRole("button", { name: "업데이트 확인" }));
    await flush();

    expect(checkNowMock).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "최신 버전입니다" })).toBeEnabled();
  });

  it("offers the new version, then installs it on the second click", async () => {
    checkNowMock.mockResolvedValue(makeUpdaterStatus({ state: "available", available: OFFER }));
    installNowMock.mockResolvedValue(
      makeUpdaterStatus({ state: "downloading", available: OFFER, progress: { downloaded: 0, total: null } }),
    );
    render(<UpdateCheckButton />);

    fireEvent.click(screen.getByRole("button", { name: "업데이트 확인" }));
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "1.1.18 설치" }));
    await flush();

    expect(installNowMock).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "다운로드 중…" })).toBeDisabled();
  });

  it.each<[UpdateState, string]>([
    ["checking", "확인 중…"],
    ["downloading", "다운로드 중…"],
    ["installing", "설치 중…"],
  ])("is disabled while the updater is %s", (state, label) => {
    render(<UpdateCheckButton />);

    show({ state, available: state === "checking" ? null : OFFER });

    expect(screen.getByRole("button", { name: label })).toBeDisabled();
  });

  it("disables itself while its own command is in flight", async () => {
    checkNowMock.mockReturnValue(new Promise(() => {}));
    render(<UpdateCheckButton />);

    fireEvent.click(screen.getByRole("button", { name: "업데이트 확인" }));
    await flush();

    expect(screen.getByRole("button", { name: "확인 중…" })).toBeDisabled();
  });

  it("is disabled with the reason as its tooltip when the updater is not configured", () => {
    render(<UpdateCheckButton />);

    show({ state: "notConfigured", notConfiguredReason: "emptyPubkey" });

    const button = screen.getByRole("button", { name: "업데이트 설정 안 됨" });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("title", "이 빌드에는 업데이트 서명 키가 들어 있지 않습니다.");
  });

  it("offers a retry check after the updater reports a failed check, with the failure as its tooltip", async () => {
    checkNowMock.mockResolvedValue(makeUpdaterStatus({ state: "upToDate" }));
    render(<UpdateCheckButton />);

    show({
      state: "error",
      error: { endpoint: null, stage: "dns", detail: "no such host", elapsedMs: 7 },
    });

    const button = screen.getByRole("button", { name: "업데이트 실패" });
    expect(button).toBeEnabled();
    expect(button).toHaveAttribute("title", "DNS 조회 — no such host");
    fireEvent.click(button);
    await flush();
    expect(checkNowMock).toHaveBeenCalledTimes(1);
  });

  it("keeps the install offer through a failed download, so it can be retried", () => {
    render(<UpdateCheckButton />);

    show({
      state: "error",
      available: OFFER,
      error: { endpoint: null, stage: "download", detail: "connection reset", elapsedMs: 5 },
    });

    const button = screen.getByRole("button", { name: "1.1.18 설치" });
    expect(button).toBeEnabled();
    expect(button).toHaveAttribute("title", "다운로드 — connection reset");
  });

  it("installs on a kill switch even with nothing on offer yet", async () => {
    installNowMock.mockResolvedValue(makeUpdaterStatus({ state: "checking", required: true }));
    render(<UpdateCheckButton />);

    show({ state: "upToDate", required: true });
    fireEvent.click(screen.getByRole("button", { name: "지금 설치" }));
    await flush();

    expect(installNowMock).toHaveBeenCalledTimes(1);
    expect(checkNowMock).not.toHaveBeenCalled();
  });

  it("shows the offered version on a kill switch, and a running check on one as a disabled check", () => {
    render(<UpdateCheckButton />);

    show({ state: "available", available: OFFER, required: true });
    expect(screen.getByRole("button", { name: "1.1.18 설치" })).toBeEnabled();

    show({ state: "checking", required: true });
    expect(screen.getByRole("button", { name: "확인 중…" })).toBeDisabled();
  });

  it("surfaces a failed check instead of throwing", async () => {
    checkNowMock.mockRejectedValue(new Error("endpoint unreachable"));
    render(<UpdateCheckButton />);

    fireEvent.click(screen.getByRole("button", { name: "업데이트 확인" }));
    await flush();

    const button = screen.getByRole("button", { name: "업데이트 실패" });
    expect(button).toBeEnabled();
    expect(button).toHaveAttribute("title", "endpoint unreachable");
  });

  it("surfaces a failed install and leaves the offer to retry", async () => {
    installNowMock.mockRejectedValue(new Error("signature mismatch"));
    render(<UpdateCheckButton />);
    show({ state: "available", available: OFFER });

    fireEvent.click(screen.getByRole("button", { name: "1.1.18 설치" }));
    await flush();

    const button = screen.getByRole("button", { name: "1.1.18 설치" });
    expect(button).toBeEnabled();
    expect(button).toHaveAttribute("title", "signature mismatch");
  });
});
