import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { FileInfoCard } from "./FileInfoCard";
import { makeDevice } from "@/test/fixtures";
import { formatDateTime } from "@/lib/format";

const DEVICE = makeDevice({
  id: 3,
  name: "Dino",
  statusMessage: "Ready",
  motionTotalTimeMs: 65_000,
  motionCurrentTimeMs: 5_000,
  motionState: "Playing",
  cardStatus: "Playing",
  motionProgress: 5_000 / 65_000,
  powerStatus: "ON",
  motorCount: 2,
  addressHex: "0x0013A20012345678",
  motionDataCount: 10,
  motionCreatedAt: "2026-05-11T10:00:00Z",
});

describe("FileInfoCard", () => {
  it("puts the action in the card's header row, next to the title", () => {
    render(<FileInfoCard device={DEVICE} action={<button type="button">파일 바꾸기</button>} />);

    const heading = screen.getByRole("heading", { name: "파일 정보" });
    const action = screen.getByRole("button", { name: "파일 바꾸기" });
    expect(action.parentElement).toBe(heading.parentElement);
  });

  it("shows the formatted duration and a localized 24-hour created-at, not the raw ISO text", () => {
    render(<FileInfoCard device={DEVICE} />);

    expect(screen.getByText("01:05")).toBeInTheDocument(); // same mm:ss as the dashboard card
    const createdAt = formatDateTime(Date.parse("2026-05-11T10:00:00Z"), "ko");
    expect(createdAt).toMatch(/^2026\. 5\. 1[12]\. \d{2}:\d{2}$/);
    expect(screen.getByText(createdAt)).toBeInTheDocument();
    expect(screen.queryByText(/2026-05-11/)).not.toBeInTheDocument();
  });

  it("shows the translated 알 수 없음 placeholder, not the English literal, when unavailable", () => {
    render(<FileInfoCard device={{ ...DEVICE, motionTotalTimeMs: 0, motionCreatedAt: null }} />);

    expect(screen.getAllByText("알 수 없음")).toHaveLength(2);
    expect(screen.queryByText("Unknown")).not.toBeInTheDocument();
  });

  it("shows 알 수 없음 for all three fields when there is no device", () => {
    render(<FileInfoCard device={null} />);

    expect(screen.getAllByText("알 수 없음")).toHaveLength(3);
  });

  it("shows 알 수 없음 as Data Points until the files are listed, and 0 once listed empty", () => {
    const { rerender } = render(<FileInfoCard device={{ ...DEVICE, motionDataCount: null }} />);

    expect(screen.getByText("알 수 없음")).toBeInTheDocument();
    expect(screen.queryByText("0")).not.toBeInTheDocument();

    rerender(<FileInfoCard device={{ ...DEVICE, motionDataCount: 0 }} />);
    expect(screen.getByText("0")).toBeInTheDocument();
  });
});
