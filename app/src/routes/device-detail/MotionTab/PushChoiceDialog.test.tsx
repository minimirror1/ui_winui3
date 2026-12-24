import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { deviceListMotionFiles, devicePushMotionFile } from "@/ipc/motionFiles";
import type { MotionPushChoiceDto } from "@/ipc/MotionPushChoiceDto";
import type { MotionPushDto } from "@/ipc/MotionPushDto";
import { MotionTransferIndicator } from "@/shell/MotionTransferIndicator";
import { useMotionTransferStore } from "@/stores/motionTransferStore";
import { MotionTab } from "./MotionTab";

vi.mock("@/ipc/motionFiles", () => ({
  deviceCancelMotionTransfer: vi.fn(),
  deviceListMotionFiles: vi.fn(),
  deviceMotionPushPlans: vi.fn(() => new Promise(() => {})),
  devicePullMotionFile: vi.fn(),
  devicePushMotionFile: vi.fn(),
}));

const listMotionFiles = vi.mocked(deviceListMotionFiles);
const pushMotionFile = vi.mocked(devicePushMotionFile);

const HELD = { heldTotalBytes: 1000, heldCrc32: 0xabcd };
const START_OVER = { kind: "startOver", ...HELD };

function dto(overrides: Partial<MotionPushDto>): MotionPushDto {
  return {
    success: false,
    path: "Motion/clip.bin",
    matched: false,
    hostCrc32: 1,
    deviceCrc32: 0,
    cancelled: false,
    statusMessage: "",
    errorDetail: "",
    ...overrides,
  };
}

const STORED = dto({ success: true, matched: true, outcome: "pushStoredMatched" });

function asks(choice: Partial<MotionPushChoiceDto> = {}): MotionPushDto {
  return dto({
    outcome: "pushNeedsChoice",
    choice: { state: "resumable", heldBytes: 419, totalBytes: 1000, ...HELD, ...choice },
  });
}

/** jsdom File lacks arrayBuffer(); real browsers have it. */
function clip(): File {
  const file = new File(["hello"], "clip.bin");
  Object.defineProperty(file, "arrayBuffer", {
    value: async () => new TextEncoder().encode("hello").buffer,
  });
  return file;
}

/** Picks clip.bin on device 3 and presses 전송. */
async function send() {
  await act(async () => {
    render(<MotionTab deviceId={3} />);
  });
  fireEvent.change(screen.getByLabelText("파일 선택", { selector: "input" }), {
    target: { files: [clip()] },
  });
  await press("전송");
}

async function press(name: string) {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });
}

const buttons = () => within(screen.getByRole("dialog")).getAllByRole("button").map((b) => b.textContent);
const starts = () => pushMotionFile.mock.calls.map((call) => call[4]);

beforeEach(() => {
  useMotionTransferStore.getState().reset();
  listMotionFiles.mockReset();
  listMotionFiles.mockResolvedValue({ success: true, files: [], statusMessage: "", errorDetail: "" });
  pushMotionFile.mockReset();
  pushMotionFile.mockResolvedValue(STORED);
});

afterEach(() => useMotionTransferStore.getState().reset());

describe("asking before a push", () => {
  it("shows how much the device holds and resumes only once told to", async () => {
    pushMotionFile.mockResolvedValueOnce(asks());
    await send();

    const dialog = await screen.findByRole("dialog", { name: "이어서 전송하시겠습니까?" });
    expect(dialog).toHaveTextContent("장치에 있는 데이터: 419 / 1,000바이트");
    expect(within(dialog).getByRole("progressbar")).toHaveAttribute("aria-valuenow", "41");
    expect(buttons()).toEqual(["취소", "처음부터 다시 보내기", "이어받기"]);
    expect(screen.getByRole("button", { name: "이어받기" })).toHaveFocus();
    expect(starts()).toEqual([null]);

    await press("이어받기");

    expect(starts()).toEqual([null, { kind: "resume" }]);
    expect(pushMotionFile.mock.calls[1].slice(0, 3)).toEqual(pushMotionFile.mock.calls[0].slice(0, 3));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("전송 완료"));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("starts over with the identity of what was shown", async () => {
    pushMotionFile.mockResolvedValueOnce(asks());
    await send();
    await press("처음부터 다시 보내기");
    expect(starts()).toEqual([null, START_OVER]);
  });

  it("sends nothing on cancel or Escape, and claims no result", async () => {
    pushMotionFile.mockResolvedValue(asks());
    await send();
    await press("취소");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "전송" })).toBeEnabled();

    await press("전송");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(starts()).toEqual([null, null]);
    expect(useMotionTransferStore.getState().lastFinished).toBeNull();
  });

  it("asks again when the device changed in the meantime", async () => {
    pushMotionFile.mockResolvedValueOnce(asks()).mockResolvedValueOnce(asks({ state: "nothingHeld", heldBytes: 0 }));
    await send();
    await press("이어받기");
    expect(screen.getByRole("dialog", { name: "이어받을 데이터가 없습니다" })).toBeInTheDocument();
    expect(buttons()).toEqual(["취소", "처음부터 보내기"]);
  });

  it("does not send a file the device already has unless told to", async () => {
    pushMotionFile.mockResolvedValue(asks({ state: "alreadyStored", heldBytes: 0, heldTotalBytes: 0, heldCrc32: 0 }));
    await send();
    expect(screen.getByRole("dialog", { name: "장치에 이미 같은 파일이 있습니다" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "보내지 않기" })).toHaveFocus();
    await press("보내지 않기");
    expect(starts()).toEqual([null]);

    await press("전송");
    await press("다시 보내기");
    expect(starts()[2]).toEqual({ kind: "startOver", heldTotalBytes: 0, heldCrc32: 0 });
  });

  it("warns before replacing another file's data, with cancel as the default", async () => {
    pushMotionFile.mockResolvedValueOnce(asks({ state: "otherPartialActive", heldBytes: 500, heldTotalBytes: 2000 }));
    await send();
    const dialog = screen.getByRole("dialog", { name: "장치에 남아 있는 다른 전송 데이터를 지우시겠습니까?" });
    expect(dialog).toHaveTextContent("500 / 2,000바이트");
    expect(dialog).toHaveTextContent("다른 곳에서 지금 전송하는 중일 수 있습니다.");
    expect(screen.getByRole("button", { name: "취소" })).toHaveFocus();
    await press("지우고 처음부터 보내기");
    expect(starts()[1]).toEqual({ ...START_OVER, heldTotalBytes: 2000 });
  });

  it("offers no resume when the held data differs from the file", async () => {
    pushMotionFile.mockResolvedValueOnce(asks({ state: "mismatch" }));
    await send();
    expect(screen.getByRole("dialog", { name: "이어받을 수 없습니다" })).toBeInTheDocument();
    expect(buttons()).toEqual(["취소", "처음부터 다시 보내기"]);
  });

  it("waits in the sidebar when the user left the device page", async () => {
    pushMotionFile.mockResolvedValueOnce(asks());
    const onNavigate = vi.fn();
    render(<MotionTransferIndicator onNavigate={onNavigate} />);
    await act(async () => {
      await useMotionTransferStore.getState().push(3, clip(), "clip.bin");
    });
    fireEvent.click(screen.getByRole("button", { name: "모션 전송 확인 필요" }));
    expect(onNavigate).toHaveBeenCalledWith("/devices/3?tab=motion-files");
  });
});

describe("a push that was cut off", () => {
  it("says what the device kept", async () => {
    pushMotionFile.mockResolvedValue(dto({ outcome: "pushPartialKept", keptBytes: 2048 }));
    await send();
    expect(screen.getByRole("alert")).toHaveTextContent("장치에 2.0 KB가 남아 있으며");
  });
});

describe("progress of a resumed push", () => {
  it("counts speed and ETA from the bytes the device already had", async () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(1_000);
    pushMotionFile.mockReturnValue(new Promise(() => {}));
    void useMotionTransferStore.getState().push(3, clip(), "clip.bin", { kind: "resume" });
    const progress = (transferredBytes: number, atMs: number) => {
      now.mockReturnValue(atMs);
      useMotionTransferStore.getState().applyProgress({
        deviceId: 3,
        path: "Motion/clip.bin",
        transferredBytes,
        resumedFromBytes: 5_000,
        totalBytes: 10_000,
        retries: 0,
      });
    };
    progress(5_000, 4_000);
    progress(6_000, 6_000);
    expect(useMotionTransferStore.getState().active).toMatchObject({
      startedAt: 1_000,
      start: { bytes: 5_000, atMs: 4_000 },
      latest: { bytes: 6_000, atMs: 6_000 },
    });
    now.mockRestore();
  });
});
