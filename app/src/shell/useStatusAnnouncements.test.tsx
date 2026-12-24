import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { describeBackendError } from "@/ipc/backendErrors";
import { serialConnect, serialDisconnect, serialStatus } from "@/ipc/serial";
import type { TimeSyncStatusDto } from "@/ipc/TimeSyncStatusDto";
import { Toaster } from "@/components/Toaster";
import { connectionInitialState, useConnectionStore, type ConnectError } from "@/stores/connectionStore";
import { useMotionTransferStore, type ActiveMotionTransfer } from "@/stores/motionTransferStore";
import { useTimeSyncStore } from "@/stores/timeSyncStore";
import { useToastStore } from "@/stores/toastStore";
import { useTrafficStore } from "@/stores/trafficStore";
import { ANNOUNCE_CLEAR_MS, announce, resetAnnouncer, useAnnouncerStore } from "./announcer";
import { StatusAnnouncer } from "./StatusAnnouncer";
import { ANNOUNCE_COALESCE_MS, useStatusAnnouncements } from "./useStatusAnnouncements";

vi.mock("@/ipc/serial", () => ({
  listSerialPorts: vi.fn(),
  serialConnect: vi.fn(),
  serialDisconnect: vi.fn(),
  serialStatus: vi.fn(),
}));

function Harness() {
  useStatusAnnouncements();
  return (
    <>
      <StatusAnnouncer />
      <Toaster />
    </>
  );
}

/** Every non-empty text the live region was given, in order. */
let spoken: string[] = [];
let stopRecording: () => void;

function advance(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

/** Past the coalescing window and the clear-then-set delay. */
function settle() {
  advance(ANNOUNCE_COALESCE_MS + ANNOUNCE_CLEAR_MS + 10);
}

function set<T>(store: { setState: (partial: Partial<T>) => void }, partial: Partial<T>) {
  act(() => store.setState(partial));
}

const connected = (port = "COM3") => ({ connected: true, port, baudRate: 115_200, virtualMode: false });
const disconnected = () => ({ connected: false, port: null, baudRate: null, virtualMode: false });

function timeSync(isSynchronized: boolean, lastError: string | null = null): TimeSyncStatusDto {
  return { isSynchronized, syncedServer: null, lastSyncUtc: null, correctionSeconds: 0, lastError };
}

function connectError(raw: string): ConnectError {
  return { ...describeBackendError(raw), operation: "connect" };
}

function activeTransfer(name = "clip.bin"): ActiveMotionTransfer {
  return {
    deviceId: 3,
    direction: "push",
    name,
    startedAt: 1,
    start: { bytes: 0, atMs: 1 },
    latest: { bytes: 0, atMs: 1 },
    totalBytes: 1000,
    retries: 0,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  useConnectionStore.setState(connectionInitialState);
  useTrafficStore.setState({ serverOnline: false, serverUplinkActive: false, serverDownlinkActive: false });
  useTimeSyncStore.setState({ status: timeSync(false) });
  useMotionTransferStore.getState().reset();
  useToastStore.setState({ toasts: [] });
  resetAnnouncer();
  spoken = [];
  stopRecording = useAnnouncerStore.subscribe(({ message }) => {
    if (message) spoken.push(message);
  });
});

afterEach(() => {
  stopRecording();
  vi.useRealTimers();
});

describe("StatusAnnouncer / announce()", () => {
  it("puts the message into the one polite, atomic live region", () => {
    render(<StatusAnnouncer />);
    act(() => announce("테스트 안내"));
    advance(ANNOUNCE_CLEAR_MS);
    const region = screen.getByRole("status");
    expect(region).toHaveAttribute("aria-live", "polite");
    expect(region).toHaveAttribute("aria-atomic", "true");
    expect(region).toHaveClass("sr-only");
    expect(region).toHaveTextContent("테스트 안내");
  });

  it("re-announces the same text as a new event by clearing the region first", () => {
    render(<StatusAnnouncer />);
    act(() => announce("같은 말"));
    advance(ANNOUNCE_CLEAR_MS);
    act(() => announce("같은 말"));
    expect(screen.getByRole("status")).toHaveTextContent("");
    advance(ANNOUNCE_CLEAR_MS);
    expect(screen.getByRole("status")).toHaveTextContent("같은 말");
    expect(spoken).toEqual(["같은 말", "같은 말"]);
  });

  it("skips a message a toast already shows", () => {
    render(<Harness />);
    act(() => {
      useToastStore.getState().show("COM3에 연결됐습니다", { variant: "success" });
    });
    act(() => announce("COM3에 연결됐습니다"));
    advance(ANNOUNCE_CLEAR_MS);
    expect(spoken).toEqual([]);
  });
});

describe("useStatusAnnouncements — serial link", () => {
  it("is silent on first mount, whatever the initial state", () => {
    useConnectionStore.setState({ status: connected() });
    useTrafficStore.setState({ serverOnline: true });
    useTimeSyncStore.setState({ status: timeSync(false, "timeout") });
    render(<Harness />);
    settle();
    expect(spoken).toEqual([]);
  });

  it("ignores polls that re-set the same state, then announces one transition once", () => {
    useConnectionStore.setState({ status: connected() });
    render(<Harness />);
    for (let i = 0; i < 10; i += 1) {
      set(useConnectionStore, { status: connected(), ports: [`COM${i}`] });
      advance(500);
    }
    settle();
    expect(spoken).toEqual([]);

    set(useConnectionStore, { status: disconnected() });
    settle();
    for (let i = 0; i < 10; i += 1) {
      set(useConnectionStore, { status: disconnected() });
    }
    settle();
    expect(spoken).toEqual(["장치 연결이 끊겼습니다"]);
  });

  it("announces a connect with the port name (no toast, e.g. the startup auto-connect)", () => {
    render(<Harness />);
    set(useConnectionStore, { status: connected("COM7") });
    settle();
    expect(spoken).toEqual(["COM7에 연결됐습니다"]);
  });

  it("names the requested port, like the connect toast, when the status carries no port name", () => {
    render(<Harness />);
    set(useConnectionStore, {
      status: { ...connected(), port: "" },
      lastConnect: { port: "COM5", baudRate: 115_200, virtualMode: false, linkKind: "xbee" },
    });
    settle();
    expect(spoken).toEqual(["COM5에 연결됐습니다"]);
  });

  it("says the user disconnected, not that the link was lost, after 연결 해제", async () => {
    vi.mocked(serialDisconnect).mockResolvedValue(disconnected());
    useConnectionStore.setState({ status: connected() });
    render(<Harness />);

    await act(async () => {
      await useConnectionStore.getState().disconnect();
    });
    settle();

    expect(spoken).toEqual(["연결을 해제했습니다"]);
    expect(useToastStore.getState().toasts).toEqual([]);
  });

  it("after a manual disconnect and reconnect, a later drop found by a status refresh is announced as lost", async () => {
    vi.mocked(serialDisconnect).mockResolvedValue(disconnected());
    vi.mocked(serialConnect).mockResolvedValue(connected());
    vi.mocked(serialStatus).mockResolvedValue(disconnected());
    useConnectionStore.setState({ status: connected() });
    render(<Harness />);
    await act(async () => {
      await useConnectionStore.getState().disconnect();
    });
    settle();
    await act(async () => {
      await useConnectionStore.getState().connect("COM3", 115_200, false, "xbee");
    });
    settle();

    await act(async () => {
      await useConnectionStore.getState().refreshStatus();
    });
    settle();

    expect(spoken).toEqual(["연결을 해제했습니다", "COM3에 연결됐습니다", "장치 연결이 끊겼습니다"]);
  });

  it("does not repeat a connect or an unexpected drop that already raised a toast", () => {
    render(<Harness />);
    act(() => {
      useConnectionStore.setState({ status: connected("COM3") });
      useToastStore.getState().show("COM3에 연결됐습니다", { variant: "success" });
    });
    settle();
    act(() => useConnectionStore.getState().applyConnectionChanged(disconnected()));
    settle();
    expect(useToastStore.getState().toasts.map((toast) => toast.message)).toContain("장치 연결이 끊겼습니다");
    expect(spoken).toEqual([]);
  });

  it("announces each failed connect, and stays silent when the error is just cleared", () => {
    render(<Harness />);
    const lastConnect = { port: "COM3", baudRate: 115_200, virtualMode: false, linkKind: "xbee" as const };
    set(useConnectionStore, { error: connectError("Access is denied."), lastConnect });
    settle();
    expect(spoken).toHaveLength(1);
    expect(spoken[0]).toMatch(/^COM3 포트에 연결하지 못했습니다\. /);

    // A retry that fails the same way is a new event.
    set(useConnectionStore, { connecting: true });
    set(useConnectionStore, { error: connectError("Access is denied."), connecting: false });
    settle();
    expect(spoken).toHaveLength(2);

    act(() => useConnectionStore.getState().clearError());
    settle();
    expect(spoken).toHaveLength(2);
  });

  it("coalesces flapping inside the window into the final state only", () => {
    useConnectionStore.setState({ status: connected() });
    render(<Harness />);
    // Down and back up within the window: nothing changed in the end.
    set(useConnectionStore, { status: disconnected() });
    advance(400);
    set(useConnectionStore, { status: connected() });
    settle();
    expect(spoken).toEqual([]);

    // Down, up, down: one announcement for the final "down".
    set(useConnectionStore, { status: disconnected() });
    advance(400);
    set(useConnectionStore, { status: connected() });
    advance(400);
    set(useConnectionStore, { status: disconnected() });
    settle();
    expect(spoken).toEqual(["장치 연결이 끊겼습니다"]);
  });

  it("never announces serial or server traffic activity", () => {
    render(<Harness />);
    act(() => {
      for (let i = 0; i < 20; i += 1) {
        useTrafficStore.getState().pulseSerial(i % 2 ? "rx" : "tx");
        vi.advanceTimersByTime(100);
      }
    });
    act(() => {
      useTrafficStore.getState().applyServerStatus({ isServerOnline: false, isUplinkActive: true, isDownlinkActive: true });
    });
    settle();
    expect(spoken).toEqual([]);
  });
});

describe("useStatusAnnouncements — server", () => {
  const online = (isServerOnline: boolean) =>
    act(() =>
      useTrafficStore.getState().applyServerStatus({ isServerOnline, isUplinkActive: true, isDownlinkActive: false }),
    );

  it("stays silent on the first online, then announces offline and a reconnect once each", () => {
    render(<Harness />);
    online(true);
    settle();
    expect(spoken).toEqual([]);

    online(false);
    settle();
    online(false);
    settle();
    expect(spoken).toEqual(["서버 연결이 끊겼습니다"]);

    for (let i = 0; i < 5; i += 1) online(true);
    settle();
    expect(spoken).toEqual(["서버 연결이 끊겼습니다", "서버에 다시 연결됐습니다"]);
  });
});

describe("useStatusAnnouncements — time sync", () => {
  it("announces only ok → failed and failed → ok", () => {
    render(<Harness />);
    set(useTimeSyncStore, { status: timeSync(true) }); // unknown → ok (startup hydrate)
    settle();
    expect(spoken).toEqual([]);

    set(useTimeSyncStore, { status: timeSync(false, "timeout") });
    settle();
    set(useTimeSyncStore, { status: timeSync(false, "dns") }); // still failed
    settle();
    expect(spoken).toEqual(["시간 동기화에 실패했습니다"]);

    set(useTimeSyncStore, { status: timeSync(true) });
    settle();
    expect(spoken).toEqual(["시간 동기화에 실패했습니다", "시간 동기화가 다시 됐습니다"]);

    act(() => {
      for (let i = 0; i < 10; i += 1) useTimeSyncStore.getState().tick();
    });
    settle();
    expect(spoken).toHaveLength(2);
  });
});

describe("useStatusAnnouncements — motion transfer", () => {
  it("announces start and finish, never progress", () => {
    render(<Harness />);
    set(useMotionTransferStore, { active: activeTransfer(), lastFinished: null });
    settle();
    expect(spoken).toEqual(["모션 파일 'clip.bin' 전송을 시작했습니다."]);

    for (let i = 1; i <= 10; i += 1) {
      act(() =>
        useMotionTransferStore
          .getState()
          .applyProgress({ deviceId: 3, path: "Motion/clip.bin", transferredBytes: i * 100, resumedFromBytes: 0, totalBytes: 1000, retries: 0 }),
      );
      advance(300);
    }
    settle();
    expect(spoken).toHaveLength(1);

    set(useMotionTransferStore, {
      active: null,
      lastFinished: { direction: "push", name: "clip.bin", outcome: "failed" },
    });
    settle();
    expect(spoken[1]).toBe("모션 파일 'clip.bin' 작업을 끝내지 못했습니다. 모션 파일 탭에서 원인을 확인하십시오.");
  });

  it("announces a quick second transfer of the same file that started and finished inside the window", () => {
    useMotionTransferStore.setState({ lastFinished: { direction: "push", name: "clip.bin", outcome: "ok" } });
    render(<Harness />);
    set(useMotionTransferStore, { active: activeTransfer(), lastFinished: null });
    advance(200);
    set(useMotionTransferStore, {
      active: null,
      lastFinished: { direction: "push", name: "clip.bin", outcome: "ok" },
    });
    settle();
    expect(spoken).toEqual(["모션 파일 'clip.bin' 작업이 끝났습니다. 모션 파일 탭에서 결과를 확인하십시오."]);
  });
});
