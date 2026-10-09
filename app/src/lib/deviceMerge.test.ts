import { describe, expect, it } from "vitest";
import { mergeDashboardDevices, summarizeMerge } from "./deviceMerge";
import type { DeviceDto } from "@/ipc/DeviceDto";
import type { SavedDeviceDto } from "@/ipc/SavedDeviceDto";

function device(overrides: Partial<DeviceDto>): DeviceDto {
  return {
    id: 1,
    name: "Device 1",
    isConnected: true,
    statusMessage: "Unknown",
    motionTotalTimeMs: 0,
    motionCurrentTimeMs: 0,
    motionState: "Idle",
    cardStatus: "Idle",
    motionProgress: 0,
    powerStatus: "OFF",
    hasError: false,
    motorCount: 0,
    addressHex: "—",
    motionDataCount: 0,
    motionCreatedAt: null,
    ...overrides,
  };
}

function saved(overrides: Partial<SavedDeviceDto>): SavedDeviceDto {
  return { id: 1, name: "Saved 1", note: null, ...overrides };
}

describe("mergeDashboardDevices", () => {
  it("classifies an id present in both lists as both", () => {
    const rows = mergeDashboardDevices(
      [saved({ id: 2 })],
      { 2: device({ id: 2 }) },
      [2],
    );

    expect(rows).toEqual([
      { id: 2, source: "both", device: device({ id: 2 }), saved: saved({ id: 2 }) },
    ]);
  });

  it("classifies a scanned-only id as scan", () => {
    const rows = mergeDashboardDevices([saved({ id: 1 })], { 5: device({ id: 5 }) }, [5]);

    expect(rows.find((row) => row.id === 5)).toEqual({
      id: 5,
      source: "scan",
      device: device({ id: 5 }),
      saved: null,
    });
  });

  it("classifies a saved-only id as saved, with device null", () => {
    const rows = mergeDashboardDevices([saved({ id: 9 })], {}, []);

    expect(rows).toEqual([{ id: 9, source: "saved", device: null, saved: saved({ id: 9 }) }]);
  });

  it("sorts rows by id ascending regardless of input order", () => {
    const rows = mergeDashboardDevices(
      [saved({ id: 9 }), saved({ id: 1 })],
      { 5: device({ id: 5 }) },
      [5],
    );

    expect(rows.map((row) => row.id)).toEqual([1, 5, 9]);
  });

  it("treats every row as scan when saved is null (no saved list loaded)", () => {
    const rows = mergeDashboardDevices(null, { 3: device({ id: 3 }) }, [3]);

    expect(rows).toEqual([{ id: 3, source: "scan", device: device({ id: 3 }), saved: null }]);
  });
});

describe("summarizeMerge", () => {
  it("counts saved/scanned/both and lists missing/extra ids", () => {
    const rows = mergeDashboardDevices(
      [saved({ id: 1 }), saved({ id: 2 })],
      { 2: device({ id: 2 }), 3: device({ id: 3 }) },
      [2, 3],
    );

    const summary = summarizeMerge(rows, null);

    expect(summary).toEqual({
      savedCount: 2,
      scannedCount: 2,
      bothCount: 1,
      missingIds: [1],
      extraIds: [3],
      outOfRangeIds: [],
    });
  });

  it("flags missing ids outside the scan range as outOfRangeIds", () => {
    const rows = mergeDashboardDevices([saved({ id: 1 }), saved({ id: 20 })], {}, []);

    const summary = summarizeMerge(rows, { startId: 1, endId: 10 });

    expect(summary.missingIds).toEqual([1, 20]);
    expect(summary.outOfRangeIds).toEqual([20]);
  });

  it("reports no outOfRangeIds when no range is given", () => {
    const rows = mergeDashboardDevices([saved({ id: 20 })], {}, []);

    const summary = summarizeMerge(rows, null);

    expect(summary.outOfRangeIds).toEqual([]);
  });
});
