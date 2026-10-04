import { describe, expect, it } from "vitest";
import {
  formatBytesPerSecond,
  formatEta,
  transferBytesPerSecond,
  transferEtaSeconds,
  transferPercent,
  UNKNOWN_VALUE_TEXT,
} from "./transferProgress";

describe("transferPercent", () => {
  it("is the real byte ratio, not a step count", () => {
    expect(transferPercent(0, 2048)).toBe(0);
    expect(transferPercent(512, 2048)).toBe(25);
    expect(transferPercent(2048, 2048)).toBe(100);
  });

  it("shows nothing rather than a guess while the total is unknown", () => {
    // A pull does not learn its total until the end-of-file chunk (`0x24` states no length),
    // so a bar drawn from an invented total would be the fake-timer bar this avoids.
    expect(transferPercent(900, null)).toBe(0);
  });

  it("cannot run past the end or below zero on a surprising count", () => {
    expect(transferPercent(4096, 2048)).toBe(100);
    expect(transferPercent(0, 0)).toBe(0);
  });
});

describe("transferBytesPerSecond", () => {
  it("averages the bytes actually moved over the time they took", () => {
    const speed = transferBytesPerSecond({ bytes: 0, atMs: 1_000 }, { bytes: 4_096, atMs: 3_000 });

    expect(speed).toBe(2_048);
  });

  it("has nothing to report before any byte has moved", () => {
    expect(transferBytesPerSecond({ bytes: 0, atMs: 1_000 }, { bytes: 0, atMs: 5_000 })).toBeNull();
  });

  it("has nothing to report before any time has passed", () => {
    expect(transferBytesPerSecond({ bytes: 0, atMs: 1_000 }, { bytes: 512, atMs: 1_000 })).toBeNull();
  });
});

describe("transferEtaSeconds", () => {
  it("is the remaining bytes at the measured rate", () => {
    expect(transferEtaSeconds(1_024, 4_096, 1_024)).toBe(3);
  });

  it("is zero once everything has moved", () => {
    expect(transferEtaSeconds(4_096, 4_096, 1_024)).toBe(0);
  });

  it("refuses to estimate without a total or without a rate", () => {
    expect(transferEtaSeconds(1_024, null, 1_024)).toBeNull();
    expect(transferEtaSeconds(1_024, 4_096, null)).toBeNull();
    expect(transferEtaSeconds(1_024, 4_096, 0)).toBeNull();
  });
});

describe("formatting", () => {
  it("scales the speed to the unit a human reads", () => {
    expect(formatBytesPerSecond(912)).toBe("912 B/s");
    expect(formatBytesPerSecond(1_024 * 1.4)).toBe("1.4 KB/s");
    expect(formatBytesPerSecond(1_024 * 1_024 * 2.1)).toBe("2.1 MB/s");
  });

  it("writes an unmeasurable speed or ETA as a dash rather than a zero", () => {
    expect(formatBytesPerSecond(null)).toBe(UNKNOWN_VALUE_TEXT);
    expect(formatEta(null)).toBe(UNKNOWN_VALUE_TEXT);
  });

  it("writes the ETA as minutes and padded seconds", () => {
    expect(formatEta(7)).toBe("0:07");
    expect(formatEta(83)).toBe("1:23");
    expect(formatEta(725)).toBe("12:05");
  });
});
