import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { hasTauriBackend } from "@/ipc/app";
import { getStartupStatus, setStartupEnabled } from "@/ipc/settings";
import type { StartupStatusDto } from "@/ipc/StartupStatusDto";
import { StartupCard } from "./StartupCard";

vi.mock("@/ipc/app", () => ({ hasTauriBackend: vi.fn() }));
vi.mock("@/ipc/settings", () => ({ getStartupStatus: vi.fn(), setStartupEnabled: vi.fn() }));

const backendMock = vi.mocked(hasTauriBackend);
const getMock = vi.mocked(getStartupStatus);
const setMock = vi.mocked(setStartupEnabled);

const status = (patch: Partial<StartupStatusDto> = {}): StartupStatusDto => ({
  supported: true,
  enabled: true,
  disabledBySystem: false,
  ...patch,
});

/** The switch, once the first status read has landed. */
const findSwitch = () => screen.findByRole("switch", { name: "Windows 시작 시 자동 실행" });

/** A promise the test resolves or rejects by hand. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("Settings — StartupCard", () => {
  beforeEach(() => {
    backendMock.mockReset().mockReturnValue(true);
    getMock.mockReset();
    setMock.mockReset();
  });

  it("shows the registry state it reads on mount", async () => {
    getMock.mockResolvedValue(status({ enabled: true }));
    render(<StartupCard />);

    const toggle = await findSwitch();
    expect(toggle).toHaveAttribute("aria-checked", "true");
    expect(toggle).toBeEnabled();
    expect(screen.getByRole("heading", { name: "시작프로그램" })).toBeInTheDocument();
    expect(screen.queryByText(/작업 관리자/)).not.toBeInTheDocument();
  });

  it("turns it off with enabled=false, disabled while pending, then shows the returned state", async () => {
    getMock.mockResolvedValue(status({ enabled: true }));
    const answer = deferred<StartupStatusDto>();
    setMock.mockReturnValue(answer.promise);
    render(<StartupCard />);

    fireEvent.click(await findSwitch());

    expect(setMock).toHaveBeenCalledWith(false);
    expect(await findSwitch()).toBeDisabled();
    // Not optimistic: still the old state until the backend answers.
    expect(await findSwitch()).toHaveAttribute("aria-checked", "true");

    answer.resolve(status({ enabled: false }));
    await waitFor(async () => expect(await findSwitch()).toHaveAttribute("aria-checked", "false"));
    expect(await findSwitch()).toBeEnabled();
  });

  it("turns it on with enabled=true", async () => {
    getMock.mockResolvedValue(status({ enabled: false }));
    setMock.mockResolvedValue(status({ enabled: true }));
    render(<StartupCard />);

    fireEvent.click(await findSwitch());

    expect(setMock).toHaveBeenCalledWith(true);
    await waitFor(async () => expect(await findSwitch()).toHaveAttribute("aria-checked", "true"));
  });

  it("on a failed write shows the error inline and reverts to the re-read state", async () => {
    getMock.mockResolvedValueOnce(status({ enabled: false })).mockResolvedValueOnce(status({ enabled: false }));
    setMock.mockRejectedValue("the startup registry entry could not be changed: access denied");
    render(<StartupCard />);

    fireEvent.click(await findSwitch());

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("시작프로그램 설정을 바꾸지 못했습니다.");
    expect(getMock).toHaveBeenCalledTimes(2);
    expect(await findSwitch()).toHaveAttribute("aria-checked", "false");
    expect(await findSwitch()).toBeEnabled();
  });

  it("hints when Task Manager disabled the entry", async () => {
    getMock.mockResolvedValue(status({ enabled: true, disabledBySystem: true }));
    render(<StartupCard />);

    await findSwitch();
    expect(screen.getByText(/작업 관리자의 시작 앱에서 꺼져 있어서/)).toBeInTheDocument();
  });

  it("is not rendered where there is no Run key", async () => {
    getMock.mockResolvedValue(status({ supported: false, enabled: false }));
    const { container } = render(<StartupCard />);

    await waitFor(() => expect(getMock).toHaveBeenCalled());
    await Promise.resolve();
    expect(container).toBeEmptyDOMElement();
  });

  it("is not rendered and asks nothing without a Tauri backend (web preview, tests)", () => {
    backendMock.mockReturnValue(false);
    const { container } = render(<StartupCard />);

    expect(container).toBeEmptyDOMElement();
    expect(getMock).not.toHaveBeenCalled();
  });

  it("a failed status read shows an error and a disabled switch instead of a blank card", async () => {
    getMock.mockRejectedValue(new Error("registry unavailable"));
    render(<StartupCard />);

    expect(await screen.findByRole("alert")).toHaveTextContent("시작프로그램 설정을 읽지 못했습니다.");
    expect(await findSwitch()).toBeDisabled();
  });
});
