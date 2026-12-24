import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { listen } from "@tauri-apps/api/event";
import { MOTION_TRANSFER_PROGRESS_EVENT } from "@/ipc/events";
import i18n from "@/i18n";
import {
  deviceCancelMotionTransfer,
  deviceListMotionFiles,
  devicePullMotionFile,
  devicePushMotionFile,
} from "@/ipc/motionFiles";
import type { MotionFileDto } from "@/ipc/MotionFileDto";
import type { MotionPullDto } from "@/ipc/MotionPullDto";
import type { MotionPushDto } from "@/ipc/MotionPushDto";
import type { MotionTransferProgressPayload } from "@/ipc/MotionTransferProgressPayload";
import { useMotionTransferStore } from "@/stores/motionTransferStore";
import { useMotionTransferEvents } from "@/shell/useMotionTransferEvents";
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

/** Handlers the tab registered for `motion://transfer-progress`, so a test can drive them. */
const progressHandlers = new Set<(event: { payload: MotionTransferProgressPayload }) => void>();

/**
 * The clock `transferBytesPerSecond` measures against. Held still unless a test moves it, so
 * speed and ETA are exact rather than dependent on how long the test took to run.
 */
let nowMs = 0;

/** Delivers one `motion://transfer-progress` event, as the backend would mid-transfer. */
async function emitProgress(payload: Partial<MotionTransferProgressPayload>) {
  const full: MotionTransferProgressPayload = {
    deviceId: 3,
    path: "Motion/big.bin",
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
function fileWithBytes(contents: string, name: string): File {
  const file = new File([contents], name, { type: "application/octet-stream" });
  Object.defineProperty(file, "arrayBuffer", {
    configurable: true,
    value: async () => new TextEncoder().encode(contents).buffer,
  });
  return file;
}

const FILES: MotionFileDto[] = [
  { name: "a.bin", size: 10, path: "Motion/a.bin" },
  { name: "b.bin", size: 20, path: "Motion/b.bin" },
];

/** One file large enough that a half-finished transfer is a meaningful ratio. */
const BIG_FILES: MotionFileDto[] = [{ name: "big.bin", size: 8_192, path: "Motion/big.bin" }];

function listing(files: MotionFileDto[] = FILES) {
  return {
    success: true,
    files,
    statusMessage: `Loaded ${files.length} motion files.`,
    errorDetail: "",
  };
}

function pullDto(overrides: Partial<MotionPullDto> = {}): MotionPullDto {
  return {
    success: true,
    path: "Motion/a.bin",
    bytes: [1, 2, 3],
    size: 3,
    hostCrc32: 0xdeadbeef,
    deviceCrc32: 0xdeadbeef,
    crcMatches: true,
    cancelled: false,
    statusMessage: "Pulled motion file (3 bytes); CRC32 matches the device.",
    errorDetail: "",
    ...overrides,
  };
}

function pushDto(overrides: Partial<MotionPushDto> = {}): MotionPushDto {
  return {
    success: true,
    path: "Motion/a.bin",
    matched: true,
    hostCrc32: 0xdeadbeef,
    deviceCrc32: 0xdeadbeef,
    cancelled: false,
    statusMessage: "Pushed motion file; the device's stored CRC32 matches.",
    errorDetail: "",
    ...overrides,
  };
}

/**
 * `MotionTab` loads its listing once on mount (Direction 1 arrives populated, like the Files
 * tab). `act`'s async form drains the mount effect's promise chain — including the `setFiles`/
 * `setListStatusMessage` it resolves to — before this returns, so callers never race it.
 */
async function renderTab(deviceId = 3) {
  await act(async () => {
    render(
      <>
        <ShellEvents />
        <MotionTab deviceId={deviceId} />
      </>,
    );
  });
}

/** The app-lifetime progress subscription `AppShell` mounts, without the rest of the shell. */
function ShellEvents() {
  useMotionTransferEvents();
  return null;
}

const originalCreateObjectURL = URL.createObjectURL;
const originalRevokeObjectURL = URL.revokeObjectURL;

beforeEach(() => {
  useMotionTransferStore.getState().reset();
});

describe("MotionTab", () => {
  beforeEach(() => {
    listMotionFiles.mockReset();
    pullMotionFile.mockReset();
    pushMotionFile.mockReset();
    cancelMotionTransfer.mockReset();
    cancelMotionTransfer.mockResolvedValue({
      cancelled: true,
      statusMessage: "Cancelling the motion file transfer.",
    });
    listMotionFiles.mockResolvedValue(listing());

    progressHandlers.clear();
    listenMock.mockReset();
    listenMock.mockImplementation((event, handler) => {
      if (event === MOTION_TRANSFER_PROGRESS_EVENT) {
        progressHandlers.add(handler as never);
      }
      return Promise.resolve(() => progressHandlers.delete(handler as never));
    });

    nowMs = 1_000;
    vi.spyOn(Date, "now").mockImplementation(() => nowMs);

    // jsdom implements neither of these — the pull success path needs them to save the file.
    URL.createObjectURL = vi.fn(() => "blob:mock");
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  });

  afterEach(() => {
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
    vi.restoreAllMocks();
  });

  it("renders the file names from deviceListMotionFiles", async () => {
    await renderTab();

    expect(screen.getByText("a.bin")).toBeInTheDocument();
    expect(screen.getByText("b.bin")).toBeInTheDocument();
  });

  it("shows each size human-readable, the exact byte count on hover, and tints the selected row", async () => {
    listMotionFiles.mockResolvedValue(
      listing([
        { name: "a.bin", size: 18_432, path: "Motion/a.bin" },
        { name: "b.bin", size: 20, path: "Motion/b.bin" },
      ]),
    );
    await renderTab();

    const size = screen.getByText("18.0 KB");
    expect(size).toHaveAttribute("title", (18_432).toLocaleString());
    expect(screen.getByText("20 B")).toBeInTheDocument();

    const row = screen.getByText("a.bin").closest("button") as HTMLElement;
    expect(row).not.toHaveClass("bg-primary-subtle");
    fireEvent.click(row);
    expect(row).toHaveAttribute("aria-pressed", "true");
    expect(row).toHaveClass("bg-primary-subtle", "text-primary");
  });

  it("surfaces a thrown IPC error as the inline status message, not an unhandled rejection", async () => {
    listMotionFiles.mockRejectedValue(new Error("not connected"));

    await renderTab();

    // Catch-block uses t("DeviceDetail_Motion_listingError", { message }) → Korean default.
    expect(
      screen.getByText("파일 목록을 불러오는 중 오류가 발생했습니다: not connected"),
    ).toBeInTheDocument();
  });

  it("choosing one file and pressing receive pulls that path only", async () => {
    pullMotionFile.mockResolvedValue(pullDto());
    await renderTab();

    fireEvent.click(screen.getByText("a.bin"));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "수신" }));
    });

    expect(pullMotionFile).toHaveBeenCalledWith(3, "Motion/a.bin");
    expect(pullMotionFile).toHaveBeenCalledTimes(1);
  });

  it("surfaces a CRC mismatch as a failure, not a success", async () => {
    pullMotionFile.mockResolvedValue(
      pullDto({
        success: false,
        crcMatches: false,
        hostCrc32: 0x1111_1111,
        deviceCrc32: 0x2222_2222,
        statusMessage:
          "Pulled motion file, but its CRC32 does not match the device's stored copy — the assembled bytes and the device's copy disagree.",
      }),
    );
    await renderTab();

    fireEvent.click(screen.getByText("a.bin"));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "수신" }));
    });

    const alert = screen.getByRole("alert");
    expect(alert.className).toContain("conn-critical");
    expect(alert).toHaveTextContent("does not match the device's stored copy");
    expect(alert).toHaveTextContent("1111111");
    expect(alert).toHaveTextContent("2222222");
    expect(screen.queryByText(/CRC32 matches the device/)).not.toBeInTheDocument();
  });

  it("starts the filename field with the picked file's name, and pushes the edited value", async () => {
    pushMotionFile.mockResolvedValue(pushDto());
    await renderTab();

    const file = fileWithBytes("hello", "clip.bin");
    const input = screen.getByLabelText("파일 선택", { selector: "input" });
    fireEvent.change(input, { target: { files: [file] } });

    const nameField = screen.getByLabelText("파일 이름") as HTMLInputElement;
    expect(nameField.value).toBe("clip.bin");

    fireEvent.change(nameField, { target: { value: "renamed.bin" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "전송" }));
    });

    await waitFor(() => expect(pushMotionFile).toHaveBeenCalledTimes(1));
    expect(pushMotionFile).toHaveBeenCalledWith(3, "Motion/renamed.bin", expect.any(Array), null, null);
  });

  it("refuses to push a file over the 2MB cap without calling devicePushMotionFile", async () => {
    await renderTab();

    const file = new File(["hello"], "big.bin", { type: "application/octet-stream" });
    Object.defineProperty(file, "size", { value: 2 * 1024 * 1024 + 1 });
    const input = screen.getByLabelText("파일 선택", { selector: "input" });
    fireEvent.change(input, { target: { files: [file] } });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "전송" }));
    });

    expect(pushMotionFile).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("2MB");
  });

  // `docs/motion-file-transfer.md` §3.3: "." and ".." are not file names under Motion/.
  it.each([".", ".."])(
    "refuses to push the dot name %j without calling devicePushMotionFile",
    async (dotName) => {
      await renderTab();

      const input = screen.getByLabelText("파일 선택", { selector: "input" });
      fireEvent.change(input, { target: { files: [fileWithBytes("hello", "clip.bin")] } });
      fireEvent.change(screen.getByLabelText("파일 이름"), { target: { value: dotName } });

      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "전송" }));
      });

      expect(pushMotionFile).not.toHaveBeenCalled();
      expect(screen.getByRole("alert")).toHaveTextContent("올바른 파일 이름을 입력하십시오.");
    },
  );
});

/**
 * The transfer panel: progress, speed, ETA, retry count and cancel.
 *
 * Each test holds the pull or push promise open so the transfer really is "in flight" while
 * `motion://transfer-progress` events are delivered — the same window in which the cancel
 * button has to be reachable.
 */
describe("MotionTab transfer panel", () => {
  /** The panel, by its accessible name. Absent entirely when no transfer is running. */
  function panel() {
    return screen.getByRole("region", { name: "전송 진행" });
  }

  /** Starts a pull of `big.bin` and leaves it unresolved. Returns its resolver. */
  async function startPull() {
    let resolvePull!: (dto: MotionPullDto) => void;
    pullMotionFile.mockReturnValue(
      new Promise<MotionPullDto>((resolve) => {
        resolvePull = resolve;
      }),
    );
    listMotionFiles.mockResolvedValue(listing(BIG_FILES));
    await renderTab();

    fireEvent.click(screen.getByText("big.bin"));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "수신" }));
    });
    return resolvePull;
  }

  /** Picks `clip.bin` to push. The pick control is never gated, so this works mid-transfer too. */
  function pickFile() {
    const input = screen.getByLabelText("파일 선택", { selector: "input" });
    fireEvent.change(input, { target: { files: [fileWithBytes("hello", "clip.bin")] } });
  }

  beforeEach(() => {
    listMotionFiles.mockReset();
    pullMotionFile.mockReset();
    pushMotionFile.mockReset();
    cancelMotionTransfer.mockReset();
    cancelMotionTransfer.mockResolvedValue({
      cancelled: true,
      statusMessage: "Cancelling the motion file transfer.",
    });
    listMotionFiles.mockResolvedValue(listing(BIG_FILES));

    progressHandlers.clear();
    listenMock.mockReset();
    listenMock.mockImplementation((event, handler) => {
      if (event === MOTION_TRANSFER_PROGRESS_EVENT) {
        progressHandlers.add(handler as never);
      }
      return Promise.resolve(() => progressHandlers.delete(handler as never));
    });

    nowMs = 1_000;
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

  it("offers no transfer panel, and so no cancel, while nothing is running", async () => {
    await renderTab();

    expect(screen.queryByRole("region", { name: "전송 진행" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "전송 취소" })).not.toBeInTheDocument();
  });

  it("derives the bar, the speed and the ETA from the transferred bytes the event carries", async () => {
    const resolvePull = await startPull();

    // Half of the 8192-byte file in two seconds: 2048 B/s, and 4096 bytes still to come.
    nowMs = 3_000;
    await emitProgress({ transferredBytes: 4_096 });

    expect(within(panel()).getByRole("progressbar")).toHaveAttribute("aria-valuenow", "50");
    expect(panel()).toHaveTextContent("2.0 KB/s");
    expect(panel()).toHaveTextContent("0:02");

    // And the bytes themselves are on screen, so the ratio is checkable against real numbers.
    expect(panel().textContent).toContain("4,096");
    expect(panel().textContent).toContain("8,192");

    await act(async () => {
      resolvePull(pullDto());
    });
  });

  it("advances only when bytes move, never on a timer", async () => {
    const resolvePull = await startPull();

    nowMs = 3_000;
    await emitProgress({ transferredBytes: 2_048 });
    expect(within(panel()).getByRole("progressbar")).toHaveAttribute("aria-valuenow", "25");

    // Ten seconds pass with no event: a timer-driven bar would have crept on. This one holds.
    nowMs = 13_000;
    expect(within(panel()).getByRole("progressbar")).toHaveAttribute("aria-valuenow", "25");

    await act(async () => {
      resolvePull(pullDto());
    });
  });

  it("shows the retry count the event reports for this transfer", async () => {
    const resolvePull = await startPull();

    const retriesRow = () => within(panel()).getByText("재시도").parentElement;
    expect(retriesRow()).toHaveTextContent("0");

    nowMs = 3_000;
    await emitProgress({ transferredBytes: 4_096, retries: 3 });
    expect(retriesRow()).toHaveTextContent("3");

    await act(async () => {
      resolvePull(pullDto());
    });
  });

  it("resets the retry count for the next transfer instead of accumulating it", async () => {
    const resolveFirst = await startPull();
    await emitProgress({ transferredBytes: 4_096, retries: 3 });
    expect(within(panel()).getByText("재시도").parentElement).toHaveTextContent("3");

    await act(async () => {
      resolveFirst(pullDto());
    });
    expect(screen.queryByRole("region", { name: "전송 진행" })).not.toBeInTheDocument();

    // A second transfer opens its own panel, and it starts from zero — this is a per-transfer
    // counter, not a lifetime one.
    let resolveSecond!: (dto: MotionPullDto) => void;
    pullMotionFile.mockReturnValue(
      new Promise<MotionPullDto>((resolve) => {
        resolveSecond = resolve;
      }),
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "수신" }));
    });

    expect(within(panel()).getByText("재시도").parentElement).toHaveTextContent("0");

    await act(async () => {
      resolveSecond(pullDto());
    });
  });

  it("reaches the cancel command while a transfer is in progress", async () => {
    const resolvePull = await startPull();

    await act(async () => {
      fireEvent.click(within(panel()).getByRole("button", { name: "전송 취소" }));
    });

    expect(cancelMotionTransfer).toHaveBeenCalledTimes(1);

    // Pressing it again during the same transfer is harmless: the command is idempotent, so
    // the tab just calls it again rather than guarding or erroring.
    await act(async () => {
      fireEvent.click(within(panel()).getByRole("button", { name: "전송 취소" }));
    });
    expect(cancelMotionTransfer).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    await act(async () => {
      resolvePull(pullDto());
    });
  });

  it("raises nothing when the cancel lands after the transfer already finished", async () => {
    // The idle answer from `device_cancel_motion_transfer`: not an error, and not a success.
    cancelMotionTransfer.mockResolvedValue({
      cancelled: false,
      statusMessage: "No motion file transfer is in progress.",
    });
    const resolvePull = await startPull();

    await act(async () => {
      fireEvent.click(within(panel()).getByRole("button", { name: "전송 취소" }));
    });

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    await act(async () => {
      resolvePull(pullDto());
    });
  });

  it("reports a cancelled pull as cancelled, saving nothing and claiming no success", async () => {
    const resolvePull = await startPull();

    await act(async () => {
      fireEvent.click(within(panel()).getByRole("button", { name: "전송 취소" }));
    });
    await act(async () => {
      resolvePull(
        pullDto({
          success: false,
          crcMatches: false,
          bytes: [],
          size: 0,
          cancelled: true,
          statusMessage: "Motion file transfer cancelled. Nothing was received.",
          errorDetail: "",
        }),
      );
    });

    expect(screen.getByText(/cancelled/i)).toBeInTheDocument();
    expect(screen.queryByText(/CRC32 matches the device/)).not.toBeInTheDocument();
    // The half-assembled bytes never reach the disk: that only happens on `crcMatches`.
    expect(URL.createObjectURL).not.toHaveBeenCalled();
    // A cancel is the user's choice, not a device fault, so it is not shouted as an alert.
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("reports a cancelled push as not stored, and does not refresh the listing", async () => {
    let resolvePush!: (dto: MotionPushDto) => void;
    pushMotionFile.mockReturnValue(
      new Promise<MotionPushDto>((resolve) => {
        resolvePush = resolve;
      }),
    );
    await renderTab();
    listMotionFiles.mockClear();

    const input = screen.getByLabelText("파일 선택", { selector: "input" });
    fireEvent.change(input, { target: { files: [fileWithBytes("hello", "clip.bin")] } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "전송" }));
    });

    await act(async () => {
      fireEvent.click(within(panel()).getByRole("button", { name: "전송 취소" }));
    });
    expect(cancelMotionTransfer).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolvePush(
        pushDto({
          success: false,
          matched: false,
          cancelled: true,
          statusMessage: "Motion file transfer cancelled. The file was not stored.",
          errorDetail: "",
        }),
      );
    });

    expect(screen.getByText(/not stored/)).toBeInTheDocument();
    expect(screen.queryByText(/stored CRC32 matches/)).not.toBeInTheDocument();
    // Nothing landed on the device, so there is nothing new to list.
    expect(listMotionFiles).not.toHaveBeenCalled();
  });

  it("closes the panel when the transfer ends, so cancel is not left pointing at nothing", async () => {
    const resolvePull = await startPull();
    expect(panel()).toBeInTheDocument();

    await act(async () => {
      resolvePull(pullDto());
    });

    expect(screen.queryByRole("region", { name: "전송 진행" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "전송 취소" })).not.toBeInTheDocument();
  });

  // Both directions share the one panel, so a second transfer started mid-flight would overwrite
  // it and the first to finish would close it for both.
  it("disables Send while a pull is in flight, and re-enables both once it finishes", async () => {
    const resolvePull = await startPull();
    pickFile();

    expect(screen.getByRole("button", { name: "전송" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "수신" })).toBeDisabled();

    await act(async () => {
      resolvePull(pullDto());
    });

    await waitFor(() => expect(screen.getByRole("button", { name: "전송" })).toBeEnabled());
    expect(screen.getByRole("button", { name: "수신" })).toBeEnabled();
    expect(pushMotionFile).not.toHaveBeenCalled();
  });

  it("disables Receive while a push is in flight, and re-enables both once it finishes", async () => {
    let resolvePush!: (dto: MotionPushDto) => void;
    pushMotionFile.mockReturnValue(
      new Promise<MotionPushDto>((resolve) => {
        resolvePush = resolve;
      }),
    );
    await renderTab();

    fireEvent.click(screen.getByText("big.bin"));
    pickFile();
    // Receive is ready before the push starts, so the disabled state below is the push's doing.
    expect(screen.getByRole("button", { name: "수신" })).toBeEnabled();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "전송" }));
    });

    expect(screen.getByRole("button", { name: "수신" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "전송" })).toBeDisabled();

    await act(async () => {
      resolvePush(pushDto());
    });

    await waitFor(() => expect(screen.getByRole("button", { name: "수신" })).toBeEnabled());
    expect(screen.getByRole("button", { name: "전송" })).toBeEnabled();
    expect(pullMotionFile).not.toHaveBeenCalled();
  });
});

/**
 * Outcome-based localization: the MotionTab renders the right language for each outcome code,
 * and falls back to `statusMessage` when `outcome` is absent.
 */
describe("MotionTab outcome localization", () => {
  const originalCreateObjectURL = URL.createObjectURL;
  const originalRevokeObjectURL = URL.revokeObjectURL;

  beforeEach(() => {
    listMotionFiles.mockReset();
    pullMotionFile.mockReset();
    pushMotionFile.mockReset();
    cancelMotionTransfer.mockReset();
    listMotionFiles.mockResolvedValue({
      success: true,
      files: FILES,
      statusMessage: "Loaded 2 motion files.",
      errorDetail: "",
      outcome: "listingOk",
    });

    listenMock.mockReset();
    listenMock.mockImplementation((event, handler) => {
      if (event === MOTION_TRANSFER_PROGRESS_EVENT) {
        progressHandlers.add(handler as never);
      }
      return Promise.resolve(() => progressHandlers.delete(handler as never));
    });

    URL.createObjectURL = vi.fn(() => "blob:mock");
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  });

  afterEach(async () => {
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
    vi.restoreAllMocks();
    // restore Korean after any English switch
    await act(async () => { await i18n.changeLanguage("ko"); });
  });

  // ── push results ────────────────────────────────────────────────────────

  it("push stored-matched outcome renders Korean success text", async () => {
    pushMotionFile.mockResolvedValue(
      pushDto({ outcome: "pushStoredMatched", matched: true, success: true }),
    );
    await renderTab();
    const input = screen.getByLabelText("파일 선택", { selector: "input" });
    fireEvent.change(input, { target: { files: [fileWithBytes("hi", "clip.bin")] } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "전송" })); });

    await waitFor(() => expect(screen.queryByRole("region", { name: "전송 진행" })).not.toBeInTheDocument());
    // Headline: the file name and the local HH:MM it finished; the CRC wording stays as the muted detail.
    const success = screen.getByRole("status");
    expect(within(success).getByText(/^'clip\.bin' 전송 완료 · 장치 저장 확인됨 · \d{2}:\d{2}$/)).toBeInTheDocument();
    expect(within(success).getByText(/전송 성공/)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("push stored-verified outcome renders Korean confirmed-with-lost-ack", async () => {
    pushMotionFile.mockResolvedValue(
      pushDto({ outcome: "pushStoredVerified", matched: true, success: true }),
    );
    await renderTab();
    const input = screen.getByLabelText("파일 선택", { selector: "input" });
    fireEvent.change(input, { target: { files: [fileWithBytes("hi", "clip.bin")] } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "전송" })); });

    await waitFor(() => expect(screen.queryByRole("region", { name: "전송 진행" })).not.toBeInTheDocument());
    expect(screen.getByText(/^'clip\.bin' 전송 완료 · 장치 저장 확인됨 · \d{2}:\d{2}$/)).toBeInTheDocument();
    expect(screen.getByText(/전송 확인됨/)).toBeInTheDocument();
  });

  it("push unconfirmed outcome renders Korean warning (never 'not stored')", async () => {
    pushMotionFile.mockResolvedValue(
      pushDto({
        outcome: "pushUnconfirmed",
        success: false,
        matched: false,
        statusMessage: "Failed to push motion file: ...did not confirm the commit.",
        errorDetail: "...did not confirm the commit.",
      }),
    );
    await renderTab();
    const input = screen.getByLabelText("파일 선택", { selector: "input" });
    fireEvent.change(input, { target: { files: [fileWithBytes("hi", "clip.bin")] } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "전송" })); });

    await waitFor(() => expect(screen.queryByRole("region", { name: "전송 진행" })).not.toBeInTheDocument());
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("확인하지 못했습니다");
    expect(alert).not.toHaveTextContent("저장되지 않았습니다");
  });

  it("push not-stored outcome renders Korean not-stored (device gave up mid-file)", async () => {
    pushMotionFile.mockResolvedValue(
      pushDto({
        outcome: "pushNotStored",
        success: false,
        matched: false,
        statusMessage: "Failed to push motion file: ...not stored.",
        errorDetail: "...not stored.",
      }),
    );
    await renderTab();
    const input = screen.getByLabelText("파일 선택", { selector: "input" });
    fireEvent.change(input, { target: { files: [fileWithBytes("hi", "clip.bin")] } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "전송" })); });

    await waitFor(() => expect(screen.queryByRole("region", { name: "전송 진행" })).not.toBeInTheDocument());
    expect(screen.getByRole("alert")).toHaveTextContent("저장되지 않았습니다");
  });

  it("push cancelled outcome renders Korean cancelled not-stored (muted, not alert)", async () => {
    pushMotionFile.mockResolvedValue(
      pushDto({ outcome: "pushCancelled", cancelled: true, success: false, matched: false }),
    );
    await renderTab();
    const input = screen.getByLabelText("파일 선택", { selector: "input" });
    fireEvent.change(input, { target: { files: [fileWithBytes("hi", "clip.bin")] } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "전송" })); });

    await waitFor(() => expect(screen.queryByRole("region", { name: "전송 진행" })).not.toBeInTheDocument());
    // Muted paragraph, not an alert
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByText(/취소/)).toHaveTextContent("저장되지 않았습니다");
  });

  it("push CRC mismatch outcome renders Korean failure (shown as alert)", async () => {
    pushMotionFile.mockResolvedValue(
      pushDto({ outcome: "pushCrcMismatch", success: false, matched: false }),
    );
    await renderTab();
    const input = screen.getByLabelText("파일 선택", { selector: "input" });
    fireEvent.change(input, { target: { files: [fileWithBytes("hi", "clip.bin")] } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "전송" })); });

    await waitFor(() => expect(screen.queryByRole("region", { name: "전송 진행" })).not.toBeInTheDocument());
    expect(screen.getByRole("alert")).toHaveTextContent("CRC32");
  });

  // ── pull results ────────────────────────────────────────────────────────

  it("pull ok outcome renders Korean success", async () => {
    pullMotionFile.mockResolvedValue(
      pullDto({ outcome: "pullOk", crcMatches: true, success: true, size: 3 }),
    );
    await renderTab();
    fireEvent.click(screen.getByText("a.bin"));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "수신" })); });

    await waitFor(() => expect(screen.queryByRole("region", { name: "전송 진행" })).not.toBeInTheDocument());
    expect(screen.getByText(/^'a\.bin' 수신 완료 · PC에 저장했습니다 · \d{2}:\d{2}$/)).toBeInTheDocument();
    expect(screen.getByText(/수신 성공/)).toBeInTheDocument();
  });

  it("pull CRC mismatch outcome renders Korean failure", async () => {
    pullMotionFile.mockResolvedValue(
      pullDto({
        outcome: "pullCrcMismatch",
        crcMatches: false,
        success: false,
        hostCrc32: 0x1111,
        deviceCrc32: 0x2222,
      }),
    );
    await renderTab();
    fireEvent.click(screen.getByText("a.bin"));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "수신" })); });

    await waitFor(() => expect(screen.queryByRole("region", { name: "전송 진행" })).not.toBeInTheDocument());
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("CRC32");
    // CRC values still shown directly
    expect(alert).toHaveTextContent("1111");
    expect(alert).toHaveTextContent("2222");
  });

  it("pull cancelled outcome renders Korean cancelled (muted, not alert)", async () => {
    pullMotionFile.mockResolvedValue(
      pullDto({ outcome: "pullCancelled", cancelled: true, crcMatches: false, success: false }),
    );
    await renderTab();
    fireEvent.click(screen.getByText("a.bin"));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "수신" })); });

    await waitFor(() => expect(screen.queryByRole("region", { name: "전송 진행" })).not.toBeInTheDocument());
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByText(/취소/)).toBeInTheDocument();
    expect(screen.getByText(/아무것도 수신/)).toBeInTheDocument();
  });

  // ── listing failure ─────────────────────────────────────────────────────

  it("listing failure outcome renders Korean failure text", async () => {
    listMotionFiles.mockResolvedValue({
      success: false,
      files: [],
      statusMessage: "Failed to load motion files: Device busy",
      errorDetail: "Device busy",
      outcome: "listingFailed",
    });
    await renderTab();
    expect(screen.getByText(/목록 불러오기 실패/)).toBeInTheDocument();
    expect(screen.getByText(/Device busy/)).toBeInTheDocument();
  });

  // ── raw fallback when outcome absent ────────────────────────────────────

  it("renders statusMessage (English) when outcome is not set", async () => {
    pullMotionFile.mockResolvedValue(
      pullDto({ outcome: undefined, crcMatches: true, success: true,
                statusMessage: "Pulled motion file (3 bytes); CRC32 matches the device." }),
    );
    await renderTab();
    fireEvent.click(screen.getByText("a.bin"));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "수신" })); });

    await waitFor(() => expect(screen.queryByRole("region", { name: "전송 진행" })).not.toBeInTheDocument());
    expect(screen.getByText("Pulled motion file (3 bytes); CRC32 matches the device.")).toBeInTheDocument();
  });

  // ── English language ────────────────────────────────────────────────────

  it("push stored-matched outcome renders English success when language is en", async () => {
    await act(async () => { await i18n.changeLanguage("en"); });
    pushMotionFile.mockResolvedValue(
      pushDto({ outcome: "pushStoredMatched", matched: true, success: true }),
    );
    await renderTab();
    const input = screen.getByLabelText("Choose file", { selector: "input" });
    fireEvent.change(input, { target: { files: [fileWithBytes("hi", "clip.bin")] } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send" })); });

    await waitFor(() => expect(screen.queryByRole("region", { name: "Transfer progress" })).not.toBeInTheDocument());
    expect(screen.getByText(/Transfer succeeded/)).toBeInTheDocument();
  });

  it("pull cancelled outcome renders English when language is en", async () => {
    await act(async () => { await i18n.changeLanguage("en"); });
    pullMotionFile.mockResolvedValue(
      pullDto({ outcome: "pullCancelled", cancelled: true, crcMatches: false, success: false }),
    );
    await renderTab();
    fireEvent.click(screen.getByText("a.bin"));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Receive" })); });

    await waitFor(() => expect(screen.queryByRole("region", { name: "Transfer progress" })).not.toBeInTheDocument());
    expect(screen.getByText(/Nothing was received/)).toBeInTheDocument();
  });
});
