import { act } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import i18n from "@/i18n";
import type { MotionFileListingDto } from "@/ipc/MotionFileListingDto";
import type { MotionPullDto } from "@/ipc/MotionPullDto";
import type { MotionPushDto } from "@/ipc/MotionPushDto";
import { listingStatusText, pullResultText, pushResultText } from "./motionResultText";

// Helpers to build minimal DTOs with an outcome set.
function push(outcome: string, overrides: Partial<MotionPushDto> = {}): MotionPushDto {
  return {
    success: false,
    path: "Motion/a.bin",
    matched: false,
    hostCrc32: 0,
    deviceCrc32: 0,
    cancelled: false,
    statusMessage: "raw English fallback",
    errorDetail: "some detail",
    outcome,
    ...overrides,
  };
}

function pull(outcome: string, overrides: Partial<MotionPullDto> = {}): MotionPullDto {
  return {
    success: false,
    path: "Motion/a.bin",
    bytes: [],
    size: 42,
    hostCrc32: 0,
    deviceCrc32: 0,
    crcMatches: false,
    cancelled: false,
    statusMessage: "raw English fallback",
    errorDetail: "some detail",
    outcome,
    ...overrides,
  };
}

function listing(outcome: string, overrides: Partial<MotionFileListingDto> = {}): MotionFileListingDto {
  return {
    success: true,
    files: [],
    statusMessage: "raw English fallback",
    errorDetail: "some detail",
    outcome,
    ...overrides,
  };
}

describe("motionResultText — Korean (default)", () => {
  afterEach(async () => {
    // restore Korean after any English switch
    await act(async () => {
      await i18n.changeLanguage("ko");
    });
  });

  describe("pushResultText", () => {
    it("pushStoredMatched → Korean success", () => {
      const text = pushResultText(push("pushStoredMatched"), i18n.t);
      expect(text).toContain("성공");
      expect(text).toContain("CRC32");
    });

    it("pushStoredVerified → Korean confirmed-with-lost-ack", () => {
      const text = pushResultText(push("pushStoredVerified"), i18n.t);
      expect(text).toContain("확인됨");
      expect(text).toContain("유실");
    });

    it("pushUnconfirmed → Korean storage-not-confirmed warning", () => {
      const text = pushResultText(push("pushUnconfirmed"), i18n.t);
      expect(text).toContain("확인하지 못했습니다");
      expect(text).not.toContain("저장되지 않았습니다");
    });

    it("pushNotStored → Korean not-stored", () => {
      const text = pushResultText(push("pushNotStored"), i18n.t);
      expect(text).toContain("저장되지 않았습니다");
    });

    it("pushCrcMismatch → Korean CRC mismatch failure", () => {
      const text = pushResultText(push("pushCrcMismatch"), i18n.t);
      expect(text).toContain("CRC32");
    });

    it("pushCancelled → Korean cancelled not-stored", () => {
      const text = pushResultText(push("pushCancelled"), i18n.t);
      expect(text).toContain("취소");
      expect(text).toContain("저장되지 않았습니다");
    });

    it("pushValidationFailed → interpolates errorDetail", () => {
      const text = pushResultText(push("pushValidationFailed", { errorDetail: "파일이 너무 큽니다" }), i18n.t);
      expect(text).toContain("파일이 너무 큽니다");
    });

    it("pushDeviceError → interpolates errorDetail", () => {
      const text = pushResultText(push("pushDeviceError", { errorDetail: "Device rejected" }), i18n.t);
      expect(text).toContain("Device rejected");
    });

    it("unknown outcome → returns raw statusMessage fallback", () => {
      const text = pushResultText(push("someFutureCode"), i18n.t);
      expect(text).toBe("raw English fallback");
    });

    it("absent outcome → returns raw statusMessage fallback", () => {
      const dto: MotionPushDto = {
        ...push("pushStoredMatched"),
        outcome: undefined,
      };
      expect(pushResultText(dto, i18n.t)).toBe("raw English fallback");
    });

    it("null outcome → returns raw statusMessage fallback", () => {
      const dto: MotionPushDto = { ...push("pushStoredMatched"), outcome: null };
      expect(pushResultText(dto, i18n.t)).toBe("raw English fallback");
    });
  });

  describe("pullResultText", () => {
    it("pullOk → Korean success with size interpolation", () => {
      const text = pullResultText(pull("pullOk", { size: 1024 }), i18n.t);
      expect(text).toContain("1024");
      expect(text).toContain("성공");
    });

    it("pullCrcMismatch → Korean CRC mismatch", () => {
      const text = pullResultText(pull("pullCrcMismatch"), i18n.t);
      expect(text).toContain("CRC32");
    });

    it("pullCancelled → Korean cancelled nothing-received", () => {
      const text = pullResultText(pull("pullCancelled"), i18n.t);
      expect(text).toContain("취소");
    });

    it("pullGaveUp → Korean device-not-responding", () => {
      const text = pullResultText(pull("pullGaveUp"), i18n.t);
      expect(text).toContain("응답하지 않아");
    });

    it("pullDeviceError → names an unsupported CMD in Korean", () => {
      const text = pullResultText(
        pull("pullDeviceError", { errorDetail: "Unsupported CMD 0x24 (ReadFileChunk)." }),
        i18n.t,
      );
      expect(text).toContain("지원하지 않는 CMD입니다 (0x24)");
    });

    it("pullDeviceError → interpolates errorDetail", () => {
      const text = pullResultText(pull("pullDeviceError", { errorDetail: "File not found." }), i18n.t);
      expect(text).toContain("File not found.");
    });

    it("unknown outcome → returns raw statusMessage fallback", () => {
      expect(pullResultText(pull("someFutureCode"), i18n.t)).toBe("raw English fallback");
    });
  });

  describe("listingStatusText", () => {
    it("listingOk → Korean count with interpolation", () => {
      const dto = listing("listingOk", { files: [{ name: "a.bin", size: 1, path: "Motion/a.bin" }, { name: "b.bin", size: 2, path: "Motion/b.bin" }] });
      const text = listingStatusText(dto, i18n.t);
      expect(text).toContain("2");
      expect(text).toContain("불러왔습니다");
    });

    it("listingEmpty → Korean no-files", () => {
      const text = listingStatusText(listing("listingEmpty"), i18n.t);
      expect(text).toContain("없습니다");
    });

    it("listingFailed → Korean failure with detail", () => {
      const text = listingStatusText(listing("listingFailed", { errorDetail: "Device busy" }), i18n.t);
      expect(text).toContain("Device busy");
    });

    it("unknown outcome → returns raw statusMessage fallback", () => {
      expect(listingStatusText(listing("someFutureCode"), i18n.t)).toBe("raw English fallback");
    });
  });
});

describe("motionResultText — English", () => {
  afterEach(async () => {
    await act(async () => {
      await i18n.changeLanguage("ko");
    });
  });

  it("pushStoredMatched → English success", async () => {
    await act(async () => { await i18n.changeLanguage("en"); });
    const text = pushResultText(push("pushStoredMatched"), i18n.t);
    expect(text).toContain("succeeded");
    expect(text).toContain("CRC32");
  });

  it("pushUnconfirmed → English storage-not-confirmed (never 'stored' or 'not stored')", async () => {
    await act(async () => { await i18n.changeLanguage("en"); });
    const text = pushResultText(push("pushUnconfirmed"), i18n.t);
    expect(text).toContain("could not be confirmed");
    expect(text).not.toMatch(/\bnot stored\b/i);
  });

  it("pushNotStored → English not-stored", async () => {
    await act(async () => { await i18n.changeLanguage("en"); });
    const text = pushResultText(push("pushNotStored"), i18n.t);
    expect(text).toContain("not stored");
  });

  it("pushCancelled → English cancelled not-stored", async () => {
    await act(async () => { await i18n.changeLanguage("en"); });
    const text = pushResultText(push("pushCancelled"), i18n.t);
    expect(text).toContain("cancelled");
    expect(text).toContain("not stored");
  });

  it("pushStoredVerified → English confirmed-with-lost-ack", async () => {
    await act(async () => { await i18n.changeLanguage("en"); });
    const text = pushResultText(push("pushStoredVerified"), i18n.t);
    expect(text).toContain("confirmed");
    expect(text).toContain("lost");
  });

  it("pullOk → English success with size", async () => {
    await act(async () => { await i18n.changeLanguage("en"); });
    const text = pullResultText(pull("pullOk", { size: 512 }), i18n.t);
    expect(text).toContain("512");
    expect(text).toContain("bytes");
  });

  it("pullCancelled → English nothing-received", async () => {
    await act(async () => { await i18n.changeLanguage("en"); });
    const text = pullResultText(pull("pullCancelled"), i18n.t);
    expect(text).toContain("cancelled");
    expect(text).toContain("Nothing");
  });

  it("listingOk → English count", async () => {
    await act(async () => { await i18n.changeLanguage("en"); });
    const dto = listing("listingOk", { files: [{ name: "a.bin", size: 1, path: "Motion/a.bin" }] });
    const text = listingStatusText(dto, i18n.t);
    expect(text).toContain("1");
    expect(text).toContain("Loaded");
  });

  it("listingEmpty → English no-files", async () => {
    await act(async () => { await i18n.changeLanguage("en"); });
    const text = listingStatusText(listing("listingEmpty"), i18n.t);
    expect(text).toContain("No motion files");
  });
});
