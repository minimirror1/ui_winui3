import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listen } from "@tauri-apps/api/event";
import { deviceRebootMcu, deviceRelayLock, deviceRelayUnlock } from "@/ipc/device";
import { DEVICE_REBOOT_ACCEPTED_EVENT } from "@/ipc/events";
import type { McuRebootDto } from "@/ipc/McuRebootDto";
import type { McuRebootOutcome } from "@/ipc/McuRebootOutcome";
import { useDeviceDetailStore } from "@/stores/deviceDetailStore";
import { makeDevice } from "@/test/fixtures";
import { McuRebootPanel } from "./McuRebootPanel";

vi.mock("@/ipc/device");
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

const rebootMcu = vi.mocked(deviceRebootMcu);
const relayUnlock = vi.mocked(deviceRelayUnlock);
const relayLock = vi.mocked(deviceRelayLock);

const DEVICE_ID = 3;
const store = () => useDeviceDetailStore.getState();

const answer = (outcome: McuRebootOutcome, over: Partial<McuRebootDto> = {}): McuRebootDto => ({
  outcome,
  errorDetail: "",
  device: null,
  relay: { isUnlocked: false, secondsRemaining: 0 },
  ...over,
});

/** The panel's own button; the dialog's has the same words. */
const openButton = () =>
  within(screen.getByRole("region", { name: "MCU 재부팅 (제어기 재부팅)" })).getByRole("button", {
    name: "MCU 재부팅",
  });
const dialog = () => screen.getByRole("dialog");
const confirmButton = () => within(dialog()).getByRole("button", { name: "MCU 재부팅" });

async function unlock() {
  await act(() => store().unlockRelay(DEVICE_ID));
}

async function rebootThroughDialog() {
  await unlock();
  fireEvent.click(openButton());
  await act(async () => {
    fireEvent.click(confirmButton());
  });
}

describe("McuRebootPanel", () => {
  let emit: (event: string, payload: unknown) => void;

  beforeEach(() => {
    vi.resetAllMocks();
    relayUnlock.mockResolvedValue({ isUnlocked: true, secondsRemaining: 15 });
    relayLock.mockResolvedValue({ isUnlocked: false, secondsRemaining: 0 });
    const handlers = new Map<string, (event: { payload: unknown }) => void>();
    vi.mocked(listen).mockImplementation(async (name, handler) => {
      handlers.set(name, handler as (event: { payload: unknown }) => void);
      return () => handlers.delete(name);
    });
    emit = (name, payload) => act(() => handlers.get(name)?.({ payload }));
    store().reset();
  });

  afterEach(() => act(() => store().reset()));

  it("needs the slide unlock and then the dialog before anything is sent", async () => {
    rebootMcu.mockResolvedValue(answer("returned"));
    render(<McuRebootPanel deviceId={DEVICE_ID} />);

    expect(openButton()).toBeDisabled();
    await unlock();
    fireEvent.click(openButton());

    expect(within(dialog()).getByText("03번 장치의 MCU를 재부팅하시겠습니까?")).toBeInTheDocument();
    expect(rebootMcu).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.click(confirmButton());
    });
    expect(rebootMcu).toHaveBeenCalledTimes(1);
    expect(rebootMcu).toHaveBeenCalledWith(DEVICE_ID);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("sends nothing when the dialog is cancelled", async () => {
    render(<McuRebootPanel deviceId={DEVICE_ID} />);
    await unlock();
    fireEvent.click(openButton());
    fireEvent.click(within(dialog()).getByRole("button", { name: "취소" }));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(rebootMcu).not.toHaveBeenCalled();
    expect(store().isRelayUnlocked).toBe(true);
  });

  it("cannot be confirmed once the lock has closed under the open dialog", async () => {
    render(<McuRebootPanel deviceId={DEVICE_ID} />);
    await unlock();
    fireEvent.click(openButton());
    await act(() => store().lockRelay(DEVICE_ID));

    expect(confirmButton()).toBeDisabled();
    expect(within(dialog()).getByText(/다시 잠겼습니다/)).toBeInTheDocument();
  });

  it("locks at once, says when the device took the command, and shows its return", async () => {
    let resolve!: (dto: McuRebootDto) => void;
    rebootMcu.mockReturnValue(new Promise((done) => (resolve = done)));
    render(<McuRebootPanel deviceId={DEVICE_ID} />);
    await rebootThroughDialog();

    expect(store().isRelayUnlocked).toBe(false);
    // Rust closes its own window as it sends. A lock call from here could get there first.
    expect(relayLock).not.toHaveBeenCalled();
    expect(screen.getByRole("status")).toHaveTextContent("재부팅 명령을 보내는 중입니다.");

    emit(DEVICE_REBOOT_ACCEPTED_EVENT, DEVICE_ID + 1);
    expect(screen.getByRole("status")).toHaveTextContent("보내는 중입니다.");
    emit(DEVICE_REBOOT_ACCEPTED_EVENT, DEVICE_ID);
    expect(screen.getByRole("status")).toHaveTextContent("다시 응답하기를 기다리는 중입니다");

    // Unlocking again meanwhile does not allow a second one.
    await unlock();
    fireEvent.click(openButton());
    await act(() => store().rebootMcu(DEVICE_ID));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(rebootMcu).toHaveBeenCalledTimes(1);

    const device = makeDevice({ id: DEVICE_ID, powerStatus: "OFF" });
    await act(async () => resolve(answer("returned", { device })));
    expect(screen.getByRole("status")).toHaveTextContent("다시 응답합니다.");
    expect(store().device).toEqual(device);
    expect(store().isRelayUnlocked).toBe(true);
  });

  it.each<[McuRebootOutcome, string]>([
    ["notReturned", "30초 안에 다시 응답하지 않았습니다."],
    ["noResponse", "장치가 명령을 받았는지 확인하지 못했습니다."],
    ["unsupported", "펌웨어는 MCU 재부팅을 지원하지 않습니다."],
    ["refused", "장치가 재부팅 명령을 거부했습니다."],
    ["locked", "릴레이 잠금이 풀려 있지 않아 재부팅 명령을 보내지 않았습니다."],
  ])("words %s as its own failure", async (outcome, text) => {
    rebootMcu.mockResolvedValue(answer(outcome));
    render(<McuRebootPanel deviceId={DEVICE_ID} />);
    await rebootThroughDialog();

    expect(screen.getByRole("alert")).toHaveTextContent(text);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("shows the device's reason for a refusal, but not the English that repeats the sentence", async () => {
    rebootMcu.mockResolvedValueOnce(answer("refused", { errorDetail: "Busy." }));
    rebootMcu.mockResolvedValueOnce(
      answer("unsupported", { errorDetail: "Unsupported CMD 0x08 (Reboot)." }),
    );
    render(<McuRebootPanel deviceId={DEVICE_ID} />);

    await rebootThroughDialog();
    expect(screen.getByRole("alert")).toHaveTextContent("(Busy.)");
    await rebootThroughDialog();
    expect(screen.getByRole("alert")).not.toHaveTextContent("0x08");
  });

  it("reports a command that could not run, and can be tried again", async () => {
    rebootMcu.mockRejectedValue(new Error("not connected to a serial port"));
    render(<McuRebootPanel deviceId={DEVICE_ID} />);
    await rebootThroughDialog();

    expect(screen.getByRole("alert")).toHaveTextContent("재부팅 명령을 보내는 중 오류가 났습니다.");
    await unlock();
    expect(openButton()).toBeEnabled();
  });

  it("drops an answer that arrives after the page moved to another device", async () => {
    let resolve!: (dto: McuRebootDto) => void;
    rebootMcu.mockReturnValue(new Promise((done) => (resolve = done)));
    render(<McuRebootPanel deviceId={DEVICE_ID} />);
    await rebootThroughDialog();

    act(() => store().reset());
    await act(async () => resolve(answer("notReturned")));
    expect(store().mcuReboot).toBeNull();
  });
});
