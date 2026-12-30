import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { listen } from "@tauri-apps/api/event";
import { MOTION_TRANSFER_PROGRESS_EVENT } from "@/ipc/events";
import {
  deviceCancelMotionTransfer,
  deviceListMotionFiles,
  devicePullMotionFile,
  devicePushMotionFile,
} from "@/ipc/motionFiles";
import type { MotionPullDto } from "@/ipc/MotionPullDto";
import type { MotionPushDto } from "@/ipc/MotionPushDto";
import type { MotionTransferProgressPayload } from "@/ipc/MotionTransferProgressPayload";
import { useMotionTransferStore } from "@/stores/motionTransferStore";
import { useMotionTransferEvents } from "@/shell/useMotionTransferEvents";
import { SerialProgressIndicator } from "@/shell/SerialProgressIndicator";
import { useSerialProgressEvents } from "@/shell/useSerialProgressEvents";
import { useSerialProgressStore } from "@/stores/serialProgressStore";
import { MotionTab } from "./MotionTab";

vi.mock("@/ipc/motionFiles", () => ({
  deviceCancelMotionTransfer: vi.fn(),
  deviceListMotionFiles: vi.fn(),
  deviceMotionPushPlans: vi.fn(() => new Promise(() => {})),
  devicePullMotionFile: vi.fn(),
  devicePushMotionFile: vi.fn(),
}));

vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

const cancelMotionTransfer = vi.mocked(deviceCancelMotionTransfer);
const listMotionFiles = vi.mocked(deviceListMotionFiles);
const pullMotionFile = vi.mocked(devicePullMotionFile);
const pushMotionFile = vi.mocked(devicePushMotionFile);
const listenMock = vi.mocked(listen);

const progressHandlers = new Set<(event: { payload: MotionTransferProgressPayload }) => void>();

async function emitProgress(payload: Partial<MotionTransferProgressPayload>) {
  const full: MotionTransferProgressPayload = {
    deviceId: 3,
    path: "Motion/clip.bin",
    transferredBytes: 0,
    resumedFromBytes: 0,
    totalBytes: null,
    retries: 0,
    ...payload,
  };
  await act(async () => {
    for (const handler of progressHandlers) {
      handler({ payload: full });
    }
  });
}

/** jsdom File lacks arrayBuffer(); real browsers have it. */
function fileWithBytes(size: number, name: string): File {
  const contents = "x".repeat(size);
  const file = new File([contents], name, { type: "application/octet-stream" });
  Object.defineProperty(file, "arrayBuffer", {
    configurable: true,
    value: async () => new TextEncoder().encode(contents).buffer,
  });
  return file;
}

function listing() {
  return {
    success: true,
    files: [{ name: "big.bin", size: 8_192, path: "Motion/big.bin" }],
    statusMessage: "Loaded 1 motion files.",
    errorDetail: "",
  };
}

function pushDto(overrides: Partial<MotionPushDto> = {}): MotionPushDto {
  return {
    success: true,
    path: "Motion/clip.bin",
    matched: true,
    hostCrc32: 1,
    deviceCrc32: 1,
    cancelled: false,
    statusMessage: "Pushed motion file; the device's stored CRC32 matches.",
    errorDetail: "",
    outcome: "pushStoredMatched",
    ...overrides,
  };
}

function pullDto(): MotionPullDto {
  return {
    success: true,
    path: "Motion/big.bin",
    bytes: [1, 2, 3],
    size: 3,
    hostCrc32: 1,
    deviceCrc32: 1,
    crcMatches: true,
    cancelled: false,
    statusMessage: "Pulled.",
    errorDetail: "",
    outcome: "pullOk",
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

/** The shell (always mounted) plus the Motion tab, which a tab switch mounts and unmounts. */
function Harness({ showTab, deviceId = 3 }: { showTab: boolean; deviceId?: number }) {
  useMotionTransferEvents();
  useSerialProgressEvents();
  return (
    <>
      <SerialProgressIndicator onNavigate={onNavigate} />
      {showTab && <MotionTab deviceId={deviceId} />}
    </>
  );
}

const onNavigate = vi.fn();
let rerenderHarness: (ui: ReactElement) => void;

async function mount(showTab = true, deviceId = 3) {
  await act(async () => {
    rerenderHarness = render(<Harness showTab={showTab} deviceId={deviceId} />).rerender;
  });
}

async function setTab(showTab: boolean, deviceId = 3) {
  await act(async () => {
    rerenderHarness(<Harness showTab={showTab} deviceId={deviceId} />);
  });
}

function pickFile(size = 8_192) {
  const input = screen.getByLabelText("파일 선택", { selector: "input" });
  fireEvent.change(input, { target: { files: [fileWithBytes(size, "clip.bin")] } });
}

async function startPush() {
  const push = deferred<MotionPushDto>();
  pushMotionFile.mockReturnValue(push.promise);
  pickFile();
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "전송" }));
  });
  return push;
}

let nowMs = 0;
const originalCreateObjectURL = URL.createObjectURL;
const originalRevokeObjectURL = URL.revokeObjectURL;

beforeEach(() => {
  useMotionTransferStore.getState().reset();
  useSerialProgressStore.getState().reset();
  listMotionFiles.mockReset();
  listMotionFiles.mockResolvedValue(listing());
  pullMotionFile.mockReset();
  pushMotionFile.mockReset();
  cancelMotionTransfer.mockReset();
  cancelMotionTransfer.mockResolvedValue({ cancelled: true, statusMessage: "" });
  onNavigate.mockReset();

  progressHandlers.clear();
  listenMock.mockReset();
  listenMock.mockImplementation((event, handler) => {
    if (event === MOTION_TRANSFER_PROGRESS_EVENT) {
      progressHandlers.add(handler as never);
    }
    return Promise.resolve(() => progressHandlers.delete(handler as never));
  });

  nowMs = new Date(2026, 10, 30, 14, 5).getTime();
  vi.spyOn(Date, "now").mockImplementation(() => nowMs);
  URL.createObjectURL = vi.fn(() => "blob:mock");
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
});

afterEach(() => {
  URL.createObjectURL = originalCreateObjectURL;
  URL.revokeObjectURL = originalRevokeObjectURL;
  vi.restoreAllMocks();
});

describe("Motion transfer survives leaving the tab", () => {
  it("records a push that finishes while the tab is unmounted and shows it on return", async () => {
    await mount();
    const push = await startPush();

    await setTab(false);
    expect(screen.queryByRole("region", { name: "전송 진행" })).not.toBeInTheDocument();

    await act(async () => {
      push.resolve(pushDto());
    });
    await setTab(true);

    expect(screen.getByText("'clip.bin' 전송 완료 · 장치 저장 확인됨 · 14:05")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "전송 진행" })).not.toBeInTheDocument();
    expect(useMotionTransferStore.getState().active).toBeNull();
  });

  it("brings back the progress panel and Cancel on remount mid-transfer, with Send still disabled", async () => {
    await mount();
    const push = await startPush();
    await emitProgress({ transferredBytes: 2_048, totalBytes: 8_192 });

    await setTab(false);
    await setTab(true);

    const panel = screen.getByRole("region", { name: "전송 진행" });
    expect(panel).toHaveTextContent("2,048 / 8,192");
    // The byte counts are the shared Progress caption: the bar's accessible name, with the percent beside it (t19-c16b).
    expect(screen.getByRole("progressbar", { name: "2,048 / 8,192" })).toHaveAttribute("aria-valuenow", "25");
    expect(panel).toHaveTextContent("25%");
    fireEvent.click(screen.getByRole("button", { name: "전송 취소" }));
    expect(cancelMotionTransfer).toHaveBeenCalledTimes(1);

    // The picked file was tab-local; picking again must not allow a second, overlapping push.
    pickFile();
    expect(screen.getByRole("button", { name: "전송" })).toBeDisabled();
    fireEvent.click(screen.getByText("big.bin"));
    expect(screen.getByRole("button", { name: "수신" })).toBeDisabled();

    await act(async () => {
      push.resolve(pushDto({ success: false, matched: false, cancelled: true, outcome: "pushCancelled" }));
    });
    expect(screen.queryByRole("region", { name: "전송 진행" })).not.toBeInTheDocument();
    expect(screen.getByText("전송이 취소되었습니다. 파일은 저장되지 않았습니다.")).toBeInTheDocument();
  });

  it("keeps advancing from progress events while the tab is unmounted", async () => {
    await mount();
    await startPush();
    await setTab(false);

    await emitProgress({ transferredBytes: 4_096, totalBytes: 8_192, retries: 2 });
    expect(useMotionTransferStore.getState().active?.latest.bytes).toBe(4_096);

    await setTab(true);
    expect(screen.getByRole("region", { name: "전송 진행" })).toHaveTextContent("4,096 / 8,192");
  });

  it("re-lists after a matched push even when the tab was reopened mid-transfer", async () => {
    await mount();
    const push = await startPush();
    await setTab(false);
    await setTab(true);
    listMotionFiles.mockClear();

    await act(async () => {
      push.resolve(pushDto());
    });
    expect(listMotionFiles).toHaveBeenCalledTimes(1);
  });

  it("still saves a pulled file that arrives after the tab was left", async () => {
    const pull = deferred<MotionPullDto>();
    pullMotionFile.mockReturnValue(pull.promise);
    await mount();
    fireEvent.click(screen.getByText("big.bin"));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "수신" }));
    });
    await setTab(false);

    await act(async () => {
      pull.resolve(pullDto());
    });
    expect(HTMLAnchorElement.prototype.click).toHaveBeenCalledTimes(1);

    await setTab(true);
    expect(screen.getByText("'big.bin' 수신 완료 · PC에 저장했습니다 · 14:05")).toBeInTheDocument();
  });

  it("refuses a second transfer while one is running, even from another device's tab", async () => {
    await mount();
    await startPush();

    await setTab(true, 4);
    expect(screen.queryByRole("region", { name: "전송 진행" })).not.toBeInTheDocument();
    expect(
      screen.getByText("다른 장치에서 모션 파일을 주고받는 중입니다. 끝난 뒤에 보내거나 받을 수 있습니다."),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByText("big.bin"));
    expect(screen.getByRole("button", { name: "수신" })).toBeDisabled();

    // The store itself refuses too, not just the disabled buttons.
    await act(async () => {
      await useMotionTransferStore.getState().pull(4, "Motion/big.bin", "big.bin", 8_192);
    });
    expect(pullMotionFile).not.toHaveBeenCalled();
    expect(pushMotionFile).toHaveBeenCalledTimes(1);
  });
});

describe("SerialProgressIndicator", () => {
  // Started/finished announcements moved to the shell's StatusAnnouncer (useStatusAnnouncements.test.tsx).
  it("shows direction + percent while active, links to the device's 모션 파일 tab, and disappears after", async () => {
    await mount();
    expect(screen.queryByText(/모션 전송 중/)).not.toBeInTheDocument();

    const push = await startPush();
    expect(screen.getByRole("button", { name: "모션 전송 중 0%" })).toBeInTheDocument();

    await setTab(false);
    await emitProgress({ transferredBytes: 3_440, totalBytes: 8_192 });
    expect(screen.getByRole("button", { name: "모션 전송 중 42%" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "모션 전송 중 42%" }));
    expect(onNavigate).toHaveBeenCalledWith("/devices/3?tab=motion-files");

    await act(async () => {
      push.resolve(pushDto());
    });
    expect(screen.queryByRole("button", { name: /모션 전송 중/ })).not.toBeInTheDocument();
    expect(useMotionTransferStore.getState().lastFinished).toEqual({ direction: "push", name: "clip.bin", outcome: "ok" });
  });
});

describe("motionTransferStore", () => {
  it("ignores progress events while nothing is running", () => {
    useMotionTransferStore.getState().applyProgress({
      deviceId: 3,
      path: "Motion/x",
      transferredBytes: 10,
      resumedFromBytes: 0,
      totalBytes: 10,
      retries: 0,
    });
    expect(useMotionTransferStore.getState().active).toBeNull();
  });

  it("ignores progress events for a device other than the active transfer's", async () => {
    pushMotionFile.mockReturnValue(deferred<MotionPushDto>().promise);
    await act(async () => {
      void useMotionTransferStore.getState().push(3, fileWithBytes(100, "a.bin"), "a.bin");
    });
    useMotionTransferStore.getState().applyProgress({
      deviceId: 9,
      path: "Motion/a.bin",
      transferredBytes: 50,
      resumedFromBytes: 0,
      totalBytes: 100,
      retries: 0,
    });
    expect(useMotionTransferStore.getState().active?.latest.bytes).toBe(0);
  });

  it("drops a result that lands after reset()", async () => {
    const push = deferred<MotionPushDto>();
    pushMotionFile.mockReturnValue(push.promise);
    await act(async () => {
      void useMotionTransferStore.getState().push(3, fileWithBytes(100, "a.bin"), "a.bin");
    });
    useMotionTransferStore.getState().reset();
    await act(async () => {
      push.resolve(pushDto());
    });
    const state = useMotionTransferStore.getState();
    expect(state.active).toBeNull();
    expect(state.lastFinished).toBeNull();
    expect(state.results).toEqual({});
  });

  it("pre-flights the 2 MB cap without calling the backend or starting a transfer", async () => {
    await act(async () => {
      await useMotionTransferStore
        .getState()
        .push(3, fileWithBytes(2 * 1024 * 1024 + 1, "big.bin"), "big.bin");
    });
    expect(pushMotionFile).not.toHaveBeenCalled();
    expect(useMotionTransferStore.getState().active).toBeNull();
    expect(useMotionTransferStore.getState().results[3]?.pushError).toEqual({
      key: "DeviceDetail_MotionSizeTooLarge",
    });
  });
});
