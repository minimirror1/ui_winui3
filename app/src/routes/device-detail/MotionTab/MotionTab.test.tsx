import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  deviceListMotionFiles,
  devicePullMotionFile,
  devicePushMotionFile,
} from "@/ipc/motionFiles";
import type { MotionFileDto } from "@/ipc/MotionFileDto";
import type { MotionPullDto } from "@/ipc/MotionPullDto";
import type { MotionPushDto } from "@/ipc/MotionPushDto";
import { MotionTab } from "./MotionTab";

vi.mock("@/ipc/motionFiles", () => ({
  deviceListMotionFiles: vi.fn(),
  devicePullMotionFile: vi.fn(),
  devicePushMotionFile: vi.fn(),
}));

const listMotionFiles = vi.mocked(deviceListMotionFiles);
const pullMotionFile = vi.mocked(devicePullMotionFile);
const pushMotionFile = vi.mocked(devicePushMotionFile);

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
    render(<MotionTab deviceId={deviceId} />);
  });
}

const originalCreateObjectURL = URL.createObjectURL;
const originalRevokeObjectURL = URL.revokeObjectURL;

describe("MotionTab", () => {
  beforeEach(() => {
    listMotionFiles.mockReset();
    pullMotionFile.mockReset();
    pushMotionFile.mockReset();
    listMotionFiles.mockResolvedValue(listing());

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

  it("surfaces a thrown IPC error as the inline status message, not an unhandled rejection", async () => {
    listMotionFiles.mockRejectedValue(new Error("not connected"));

    await renderTab();

    expect(
      screen.getByText("Failed to load motion files: not connected"),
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
    expect(pushMotionFile).toHaveBeenCalledWith(3, "Motion/renamed.bin", expect.any(Array));
  });

  it("refuses to push a file over the 10MB cap without calling devicePushMotionFile", async () => {
    await renderTab();

    const file = new File(["hello"], "big.bin", { type: "application/octet-stream" });
    Object.defineProperty(file, "size", { value: 10 * 1024 * 1024 + 1 });
    const input = screen.getByLabelText("파일 선택", { selector: "input" });
    fireEvent.change(input, { target: { files: [file] } });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "전송" }));
    });

    expect(pushMotionFile).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("10MB");
  });
});
