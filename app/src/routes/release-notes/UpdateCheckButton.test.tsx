import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { UpdateCheckButton } from "./UpdateCheckButton";
import type { Update } from "@/ipc/updater";

const checkForUpdate = vi.fn();
const installUpdate = vi.fn();

vi.mock("@/ipc/updater", () => ({
  checkForUpdate: (...args: unknown[]) => checkForUpdate(...args),
  installUpdate: (...args: unknown[]) => installUpdate(...args),
}));

/** Flushes the settled `check()` / `downloadAndInstall()` promise. */
async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe("UpdateCheckButton", () => {
  beforeEach(() => {
    checkForUpdate.mockReset();
    installUpdate.mockReset();
  });

  it("reports up to date when the endpoint has no newer version", async () => {
    checkForUpdate.mockResolvedValue(null);
    render(<UpdateCheckButton />);

    fireEvent.click(screen.getByRole("button", { name: "업데이트 확인" }));
    await flush();

    expect(checkForUpdate).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "최신 버전입니다" })).toBeInTheDocument();
  });

  it("offers the new version, then installs it on the second click", async () => {
    const update = { version: "1.1.18" } as Update;
    checkForUpdate.mockResolvedValue(update);
    installUpdate.mockReturnValue(new Promise(() => {}));
    render(<UpdateCheckButton />);

    fireEvent.click(screen.getByRole("button", { name: "업데이트 확인" }));
    await flush();

    const install = screen.getByRole("button", { name: "1.1.18 설치" });
    fireEvent.click(install);
    await flush();

    expect(installUpdate).toHaveBeenCalledWith(update);
    expect(screen.getByRole("button", { name: "설치 중…" })).toBeInTheDocument();
  });

  it("surfaces a failed check instead of throwing", async () => {
    checkForUpdate.mockRejectedValue(new Error("endpoint unreachable"));
    render(<UpdateCheckButton />);

    fireEvent.click(screen.getByRole("button", { name: "업데이트 확인" }));
    await flush();

    expect(screen.getByRole("button", { name: "업데이트 확인 실패" })).toBeInTheDocument();
  });

  it("surfaces a failed install", async () => {
    checkForUpdate.mockResolvedValue({ version: "1.1.18" } as Update);
    installUpdate.mockRejectedValue(new Error("signature mismatch"));
    render(<UpdateCheckButton />);

    fireEvent.click(screen.getByRole("button", { name: "업데이트 확인" }));
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "1.1.18 설치" }));
    await flush();

    expect(screen.getByRole("button", { name: "업데이트 확인 실패" })).toBeInTheDocument();
  });
});
