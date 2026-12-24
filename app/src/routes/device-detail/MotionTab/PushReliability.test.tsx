import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import i18n from "@/i18n";
import {
  deviceListMotionFiles,
  deviceMotionPushPlans,
  devicePushMotionFile,
} from "@/ipc/motionFiles";
import type { MotionPushLevelDto } from "@/ipc/MotionPushLevelDto";
import type { MotionPushPlansDto } from "@/ipc/MotionPushPlansDto";
import { useMotionTransferStore } from "@/stores/motionTransferStore";
import { MotionTab } from "./MotionTab";
import { estimatedDurationText, estimatedSuccessText } from "./pushEstimateText";

vi.mock("@/ipc/motionFiles", () => ({
  deviceCancelMotionTransfer: vi.fn(),
  deviceListMotionFiles: vi.fn(),
  deviceMotionPushPlans: vi.fn(),
  devicePullMotionFile: vi.fn(),
  devicePushMotionFile: vi.fn(),
}));

const pushPlans = vi.mocked(deviceMotionPushPlans);
const pushMotionFile = vi.mocked(devicePushMotionFile);

function level(
  number: number,
  [chunkBytes, chunkFragments, chunkCount]: [number, number, number],
  [fragmentSpacingMs, doneTimeoutMs, responseTimeoutMs, attempts]: [number, number, number, number],
  estimates: [number, number][],
): MotionPushLevelDto {
  return {
    level: number,
    chunkBytes,
    chunkFragments,
    chunkCount,
    fragmentSpacingMs,
    doneTimeoutMs,
    responseTimeoutMs,
    attempts,
    estimates: estimates.map(([durationMs, successPercent], index) => ({
      lossPercent: [0, 20, 30][index],
      durationMs,
      successPercent,
    })),
  };
}

function plans(overrides: Partial<MotionPushPlansDto> = {}): MotionPushPlansDto {
  return {
    defaultLevel: 2,
    virtualMode: false,
    levels: [
      level(1, [4065, 137, 17], [30, 1000, 2000, 5], [[78_700, 100], [243_300, 44.3], [375_800, 0.01]]),
      level(2, [2048, 70, 32], [30, 2000, 2000, 6], [[80_300, 100], [236_600, 98.9], [439_600, 67.2]]),
      level(3, [1024, 36, 64], [35, 2500, 2000, 8], [[94_300, 100], [324_500, 99.9], [639_200, 90.5]]),
      level(4, [512, 19, 128], [45, 3000, 2500, 10], [[123_200, 100], [471_800, 100], [892_000, 99.6]]),
      level(5, [256, 10, 256], [60, 4000, 3000, 12], [[164_300, 100], [745_300, 100], [7_020_000, 99.9]]),
    ],
    ...overrides,
  };
}

async function renderWithPickedFile() {
  await act(async () => {
    render(<MotionTab deviceId={3} />);
  });
  const file = new File(["hello"], "clip.bin");
  Object.defineProperty(file, "arrayBuffer", {
    value: async () => new TextEncoder().encode("hello").buffer,
  });
  await act(async () => {
    fireEvent.change(screen.getByLabelText("파일 선택", { selector: "input" }), {
      target: { files: [file] },
    });
  });
}

const slider = () => screen.getByRole("slider", { name: "전송 신뢰도" });

async function moveTo(value: number) {
  await act(async () => {
    fireEvent.change(slider(), { target: { value: String(value) } });
  });
}

/** The estimate row whose condition starts with `link`, as [time, success]. */
function row(link: string) {
  const header = screen.getByRole("rowheader", { name: new RegExp(`^${link}`) });
  const cells = within(header.closest("tr") as HTMLElement).getAllByRole("cell");
  return cells.map((cell) => cell.textContent);
}

function setting(name: string) {
  return screen.getByText(name).nextElementSibling?.textContent;
}

describe("PushReliability", () => {
  beforeEach(() => {
    useMotionTransferStore.getState().reset();
    vi.mocked(deviceListMotionFiles).mockResolvedValue({
      success: true,
      files: [],
      statusMessage: "",
      errorDetail: "",
      outcome: "listingOk",
    });
    pushPlans.mockReset();
    pushPlans.mockResolvedValue(plans());
    pushMotionFile.mockReset();
    pushMotionFile.mockReturnValue(new Promise(() => {}));
  });

  it("starts at the backend's default level and shows its estimates and settings", async () => {
    await renderWithPickedFile();

    expect(pushPlans).toHaveBeenCalledWith(5, "Motion/clip.bin");
    expect(slider()).toHaveValue("2");
    expect(slider()).toHaveAttribute("aria-valuetext", "균형");
    expect(row("양호")).toEqual(["약 1분 20초", ">99%"]);
    expect(row("나쁨")).toEqual(["약 4분 0초", "99%"]);
    expect(row("매우 나쁨")).toEqual(["약 7분 20초", "67%"]);
    expect(setting("한 번에 보내는 크기")).toBe("2.0 KB (무선 프레임 70개), 총 32회");
    expect(setting("무선 프레임 간격 (XBee 송신 보고가 없을 때)")).toBe("30 ms");
    expect(setting("수신 확인(ACK) 대기")).toBe("2.0초");
    expect(setting("장치 응답 대기")).toBe("2.0초");
    expect(setting("응답이 없을 때 최대 시도")).toBe("6회");
    expect(screen.getByText(/추정치이며 보장이 아닙니다/)).toBeInTheDocument();
  });

  it("changes every figure with the slider, and gives no time where success is hopeless", async () => {
    await renderWithPickedFile();

    await moveTo(5);
    expect(slider()).toHaveAttribute("aria-valuetext", "매우 열악한 무선용");
    expect(row("매우 나쁨")).toEqual(["약 1시간 57분", ">99%"]);
    expect(setting("한 번에 보내는 크기")).toBe("256 B (무선 프레임 10개), 총 256회");
    expect(setting("무선 프레임 간격 (XBee 송신 보고가 없을 때)")).toBe("60 ms");
    expect(setting("수신 확인(ACK) 대기")).toBe("4.0초");
    expect(setting("장치 응답 대기")).toBe("3.0초");
    expect(setting("응답이 없을 때 최대 시도")).toBe("12회");

    await moveTo(1);
    expect(row("매우 나쁨")).toEqual(["—", "<1%"]);
  });

  it("asks again when the file name changes, as the name takes room in every chunk", async () => {
    await renderWithPickedFile();

    await act(async () => {
      fireEvent.change(screen.getByLabelText("파일 이름"), { target: { value: "longer-name.bin" } });
    });

    expect(pushPlans).toHaveBeenLastCalledWith(5, "Motion/longer-name.bin");
  });

  it("sends with the chosen level, and locks the slider while the transfer runs", async () => {
    await renderWithPickedFile();
    await moveTo(4);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "전송" }));
    });

    expect(pushMotionFile).toHaveBeenCalledWith(3, "Motion/clip.bin", expect.any(Array), 4, null);
    expect(slider()).toBeDisabled();
  });

  it("says so when virtual mode makes the estimates moot", async () => {
    pushPlans.mockResolvedValue(plans({ virtualMode: true }));
    await renderWithPickedFile();

    expect(screen.getByText(/가상 모드에서는 무선을 거치지 않으므로/)).toBeInTheDocument();
  });

  it("still sends when the levels cannot be loaded", async () => {
    pushPlans.mockRejectedValue(new Error("no backend"));
    await renderWithPickedFile();

    expect(screen.queryByRole("slider")).not.toBeInTheDocument();
    expect(screen.getByText(/전송 신뢰도 정보를 불러오지 못했습니다/)).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "전송" }));
    });
    expect(pushMotionFile).toHaveBeenCalledWith(3, "Motion/clip.bin", expect.any(Array), null, null);
  });
});

describe("estimate wording", () => {
  it("never claims certainty", () => {
    expect([100, 99.4, 98.9, 44.3, 1, 0.99, 0].map(estimatedSuccessText)).toEqual([
      ">99%",
      ">99%",
      "99%",
      "44%",
      "1%",
      "<1%",
      "<1%",
    ]);
  });

  it("rounds more the longer it takes", () => {
    const text = (ms: number) => estimatedDurationText(ms, i18n.t);
    expect(text(200)).toBe("약 1초");
    expect(text(5_400)).toBe("약 5초");
    expect(text(59_800)).toBe("약 1분 0초");
    expect(text(3_598_000)).toBe("약 60분 0초");
    expect(text(3_600_000)).toBe("약 1시간 0분");
  });
});
