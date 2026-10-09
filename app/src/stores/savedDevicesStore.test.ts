import { beforeEach, describe, expect, it, vi } from "vitest";
import { savedDevicesClear, savedDevicesLoad, savedDevicesSave } from "@/ipc/savedDevices";
import { useToastStore } from "@/stores/toastStore";
import { savedDevicesInitialState, useSavedDevicesStore } from "./savedDevicesStore";
import type { DeviceDto } from "@/ipc/DeviceDto";
import type { SavedDeviceListDto } from "@/ipc/SavedDeviceListDto";

vi.mock("@/ipc/savedDevices", () => ({
  savedDevicesLoad: vi.fn(),
  savedDevicesSave: vi.fn(),
  savedDevicesClear: vi.fn(),
}));

const mockLoad = vi.mocked(savedDevicesLoad);
const mockSave = vi.mocked(savedDevicesSave);
const mockClear = vi.mocked(savedDevicesClear);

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

function list(overrides: Partial<SavedDeviceListDto> = {}): SavedDeviceListDto {
  return {
    version: 1,
    savedAt: "2026-10-09T03:12:45Z",
    devices: [{ id: 1, name: "Device 1", note: null }],
    ...overrides,
  };
}

describe("savedDevicesStore", () => {
  beforeEach(() => {
    mockLoad.mockReset();
    mockSave.mockReset();
    mockClear.mockReset();
    useSavedDevicesStore.setState(savedDevicesInitialState);
    useToastStore.setState({ toasts: [] });
  });

  describe("load", () => {
    it("sets list to null and loaded when no file exists", async () => {
      mockLoad.mockResolvedValue(null);

      await useSavedDevicesStore.getState().load();

      expect(useSavedDevicesStore.getState()).toMatchObject({
        list: null,
        loaded: true,
        loadError: null,
      });
    });

    it("sets list when the file loads successfully", async () => {
      mockLoad.mockResolvedValue(list());

      await useSavedDevicesStore.getState().load();

      expect(useSavedDevicesStore.getState()).toMatchObject({
        list: list(),
        loaded: true,
        loadError: null,
      });
    });

    it("sets loadError and nulls the list when the IPC call rejects", async () => {
      mockLoad.mockRejectedValue(new Error("저장 장치 목록 파일이 손상되었습니다: bad json"));

      await useSavedDevicesStore.getState().load();

      expect(useSavedDevicesStore.getState()).toMatchObject({
        list: null,
        loaded: true,
        loadError: "저장 장치 목록 파일이 손상되었습니다: bad json",
      });
    });
  });

  describe("saveFromScan", () => {
    it("keeps notes for ids already saved and sends the grid's ids/names", async () => {
      useSavedDevicesStore.setState({
        list: list({ devices: [{ id: 1, name: "Old Name", note: "2F 쇼윈도" }] }),
      });
      mockSave.mockResolvedValue(list());

      await useSavedDevicesStore
        .getState()
        .saveFromScan([device({ id: 1, name: "New Name" }), device({ id: 2, name: "Device 2" })]);

      expect(mockSave).toHaveBeenCalledWith([
        { id: 1, name: "New Name", note: "2F 쇼윈도" },
        { id: 2, name: "Device 2", note: null },
      ]);
    });

    it("toasts on success", async () => {
      mockSave.mockResolvedValue(list());

      await useSavedDevicesStore.getState().saveFromScan([device({})]);

      expect(useToastStore.getState().toasts).toHaveLength(1);
    });
  });

  describe("clear", () => {
    it("nulls the list and toasts", async () => {
      mockClear.mockResolvedValue(undefined);
      useSavedDevicesStore.setState({ list: list() });

      await useSavedDevicesStore.getState().clear();

      expect(useSavedDevicesStore.getState().list).toBeNull();
      expect(useToastStore.getState().toasts).toHaveLength(1);
    });
  });
});
