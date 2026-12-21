import { beforeEach, describe, expect, it, vi } from "vitest";
import { savedDevicesClear, savedDevicesLoad, savedDevicesSave } from "@/ipc/savedDevices";
import { useToastStore } from "@/stores/toastStore";
import {
  CLEAR_UNDO_TOAST_MS,
  SAVE_FROM_SCAN_UNDO_TOAST_MS,
  savedDevicesInitialState,
  useSavedDevicesStore,
} from "./savedDevicesStore";
import type { SavedDeviceListDto } from "@/ipc/SavedDeviceListDto";
import { makeDevice as device } from "@/test/fixtures";

vi.mock("@/ipc/savedDevices", () => ({
  savedDevicesLoad: vi.fn(),
  savedDevicesSave: vi.fn(),
  savedDevicesClear: vi.fn(),
}));

const mockLoad = vi.mocked(savedDevicesLoad);
const mockSave = vi.mocked(savedDevicesSave);
const mockClear = vi.mocked(savedDevicesClear);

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
      mockLoad.mockRejectedValue(new Error("[savedDevices.corrupt] The saved device list file is corrupt: bad json"));

      await useSavedDevicesStore.getState().load();

      expect(useSavedDevicesStore.getState()).toMatchObject({
        list: null,
        loaded: true,
        loadError: "[savedDevices.corrupt] The saved device list file is corrupt: bad json",
      });
    });
  });

  describe("applyObjetNames", () => {
    it("loads the file first when needed, then writes the merged list without a toast", async () => {
      mockLoad.mockResolvedValue(list({ devices: [{ id: 1, name: "Device 1", note: "memo" }] }));
      const written = list({ devices: [{ id: 1, name: "Objet", note: "memo" }] });
      mockSave.mockResolvedValue(written);

      await useSavedDevicesStore.getState().applyObjetNames([{ deviceId: 1, objetName: "Objet" }]);

      expect(mockLoad).toHaveBeenCalledTimes(1);
      expect(mockSave).toHaveBeenCalledWith([{ id: 1, name: "Objet", note: "memo" }]);
      expect(useSavedDevicesStore.getState().list).toEqual(written);
      expect(useSavedDevicesStore.getState().saving).toBe(false);
      expect(useToastStore.getState().toasts).toHaveLength(0);
    });

    it("creates the list when there is no file yet", async () => {
      useSavedDevicesStore.setState({ list: null, loaded: true });
      mockSave.mockResolvedValue(list({ devices: [{ id: 2, name: "Head", note: null }] }));

      await useSavedDevicesStore.getState().applyObjetNames([{ deviceId: 2, objetName: "Head" }]);

      expect(mockLoad).not.toHaveBeenCalled();
      expect(mockSave).toHaveBeenCalledWith([{ id: 2, name: "Head", note: null }]);
    });

    it("writes nothing when no name changes or the file could not be read", async () => {
      useSavedDevicesStore.setState({ list: list(), loaded: true });
      await useSavedDevicesStore.getState().applyObjetNames([{ deviceId: 1, objetName: "" }]);

      useSavedDevicesStore.setState({ list: null, loaded: true, loadError: "corrupt" });
      await useSavedDevicesStore.getState().applyObjetNames([{ deviceId: 1, objetName: "Objet" }]);

      expect(mockSave).not.toHaveBeenCalled();
    });

    it("never rejects when the write fails and keeps the list", async () => {
      const before = list();
      useSavedDevicesStore.setState({ list: before, loaded: true });
      mockSave.mockRejectedValue(new Error("disk full"));

      await expect(useSavedDevicesStore.getState().applyObjetNames([{ deviceId: 1, objetName: "Objet" }])).resolves.toBeUndefined();

      expect(useSavedDevicesStore.getState().list).toBe(before);
      expect(useSavedDevicesStore.getState().saving).toBe(false);
    });
  });

  describe("saveFromScan", () => {
    it("keeps notes for ids already saved and sends the grid's ids/names", async () => {
      useSavedDevicesStore.setState({
        list: list({ devices: [{ id: 1, name: "Old Name", note: "2F 쇼윈도" }] }),
        loaded: true,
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

    function undoAction() {
      return useToastStore.getState().toasts.find((t) => t.action)!.action!;
    }

    const curated = list({
      devices: [
        { id: 1, name: "곰_01_A", note: "1F" },
        { id: 2, name: "Lobby", note: null },
        { id: 5, name: "여우_02_B", note: "not scanned" },
      ],
    });
    const scanned = [
      device({ id: 1, name: "Device 1" }),
      device({ id: 2, name: "Head" }),
      device({ id: 3, name: "Device 3" }),
    ];

    it("keeps a saved three-part name for the same id and takes the scan name otherwise", async () => {
      useSavedDevicesStore.setState({ list: curated, loaded: true });
      mockSave.mockResolvedValue(list());

      await useSavedDevicesStore.getState().saveFromScan(scanned);

      expect(mockSave).toHaveBeenCalledWith([
        { id: 1, name: "곰_01_A", note: "1F" },
        { id: 2, name: "Head", note: null },
        { id: 3, name: "Device 3", note: null },
      ]);
    });

    it("loads the file first so curated names survive a save made before the load", async () => {
      mockLoad.mockResolvedValue(curated);
      mockSave.mockResolvedValue(list());

      await useSavedDevicesStore.getState().saveFromScan([device({ id: 1, name: "Device 1" })]);

      expect(mockSave).toHaveBeenCalledWith([{ id: 1, name: "곰_01_A", note: "1F" }]);
    });

    it("shows the saved toast for 10 s with 되돌리기", async () => {
      useSavedDevicesStore.setState({ list: curated, loaded: true });
      mockSave.mockResolvedValue(list());

      await useSavedDevicesStore.getState().saveFromScan(scanned);

      const toasts = useToastStore.getState().toasts;
      expect(toasts).toHaveLength(1);
      expect(toasts[0]).toMatchObject({
        message: "저장 목록을 저장했습니다 (1대)",
        variant: "success",
        persistent: false,
        durationMs: SAVE_FROM_SCAN_UNDO_TOAST_MS,
      });
      expect(SAVE_FROM_SCAN_UNDO_TOAST_MS).toBe(10_000);
      expect(toasts[0].action?.label).toBe("되돌리기");
    });

    it("되돌리기 writes the complete previous list back, including devices the scan missed", async () => {
      useSavedDevicesStore.setState({ list: curated, loaded: true });
      mockSave.mockResolvedValueOnce(list()).mockResolvedValueOnce(curated);
      await useSavedDevicesStore.getState().saveFromScan(scanned);

      undoAction().onClick();
      await vi.waitFor(() => expect(useSavedDevicesStore.getState().list).toEqual(curated));

      expect(mockSave).toHaveBeenLastCalledWith(curated.devices, "undo");
      expect(useToastStore.getState().toasts.map((t) => t.message)).toContain("되돌렸습니다");
      expect(useSavedDevicesStore.getState().pendingUndo).toBeNull();
    });

    it("되돌리기 deletes the file again when there was no list before", async () => {
      useSavedDevicesStore.setState({ list: null, loaded: true });
      mockSave.mockResolvedValue(list());
      mockClear.mockResolvedValue(undefined);
      await useSavedDevicesStore.getState().saveFromScan([device({})]);

      undoAction().onClick();
      await vi.waitFor(() => expect(useSavedDevicesStore.getState().list).toBeNull());

      expect(mockClear).toHaveBeenCalledTimes(1);
      expect(mockClear).toHaveBeenCalledWith("undo");
      expect(mockSave).toHaveBeenCalledTimes(1);
    });

    it("offers no 되돌리기 when the existing file could not be read", async () => {
      useSavedDevicesStore.setState({ list: null, loaded: true, loadError: "corrupt" });
      mockSave.mockResolvedValue(list());

      await useSavedDevicesStore.getState().saveFromScan([device({})]);

      const toasts = useToastStore.getState().toasts;
      expect(toasts).toHaveLength(1);
      expect(toasts[0].action).toBeUndefined();
    });

    it("a newer write invalidates the undo: its toast goes and a stale click does nothing", async () => {
      useSavedDevicesStore.setState({ list: curated, loaded: true });
      mockSave.mockResolvedValue(list());
      await useSavedDevicesStore.getState().saveFromScan(scanned);
      const staleUndo = undoAction();

      await useSavedDevicesStore.getState().saveEdited([{ id: 9, name: "New", note: null }]);
      expect(useToastStore.getState().toasts.some((t) => t.action)).toBe(false);
      mockSave.mockClear();

      staleUndo.onClick();
      await Promise.resolve();

      expect(mockSave).not.toHaveBeenCalled();
    });

    it("a repeat save that changes nothing keeps 되돌리기 pointing at the original list", async () => {
      const written = list({
        devices: [
          { id: 1, name: "곰_01_A", note: "1F" },
          { id: 2, name: "Head", note: null },
          { id: 3, name: "Device 3", note: null },
        ],
      });
      useSavedDevicesStore.setState({ list: curated, loaded: true });
      mockSave.mockResolvedValue(written);

      await useSavedDevicesStore.getState().saveFromScan(scanned);
      await useSavedDevicesStore.getState().saveFromScan(scanned);
      await useSavedDevicesStore.getState().saveFromScan(scanned);
      expect(useToastStore.getState().toasts.filter((t) => t.action)).toHaveLength(1);
      mockSave.mockClear();

      undoAction().onClick();
      await vi.waitFor(() => expect(mockSave).toHaveBeenCalledWith(curated.devices, "undo"));
    });

    it("a failed repeat save that would change nothing leaves the earlier 되돌리기 usable", async () => {
      const written = list({ devices: [{ id: 1, name: "Device 1", note: null }] });
      useSavedDevicesStore.setState({ list: curated, loaded: true });
      mockSave.mockResolvedValueOnce(written).mockRejectedValueOnce(new Error("disk full"));
      await useSavedDevicesStore.getState().saveFromScan([device({ id: 1, name: "Device 1" })]);
      useSavedDevicesStore.setState({ list: written });

      await expect(
        useSavedDevicesStore.getState().saveFromScan([device({ id: 1, name: "Device 1" })]),
      ).rejects.toThrow("disk full");
      mockSave.mockClear();
      mockSave.mockResolvedValue(curated);

      undoAction().onClick();
      await vi.waitFor(() => expect(mockSave).toHaveBeenCalledWith(curated.devices, "undo"));
    });

    it("two saves in flight leave one 되돌리기, which restores the list from before both", async () => {
      useSavedDevicesStore.setState({ list: curated, loaded: true });
      mockSave.mockResolvedValue(list());

      await Promise.all([
        useSavedDevicesStore.getState().saveFromScan(scanned),
        useSavedDevicesStore.getState().saveFromScan(scanned),
      ]);
      expect(useToastStore.getState().toasts.filter((t) => t.action)).toHaveLength(1);
      mockSave.mockClear();

      undoAction().onClick();
      await vi.waitFor(() => expect(mockSave).toHaveBeenCalledWith(curated.devices, "undo"));
    });
  });

  describe("clear", () => {
    function undoAction() {
      const toast = useToastStore.getState().toasts.find((t) => t.action);
      return toast?.action;
    }

    it("nulls the list and shows one long success toast with 되돌리기", async () => {
      mockClear.mockResolvedValue(undefined);
      useSavedDevicesStore.setState({ list: list() });

      const result = await useSavedDevicesStore.getState().clear();

      expect(result).toEqual({ ok: true });
      expect(useSavedDevicesStore.getState().list).toBeNull();
      const toasts = useToastStore.getState().toasts;
      expect(toasts).toHaveLength(1);
      expect(toasts[0]).toMatchObject({
        message: "저장 목록을 지웠습니다",
        variant: "success",
        persistent: false,
        durationMs: CLEAR_UNDO_TOAST_MS,
      });
      expect(toasts[0].action?.label).toBe("되돌리기");
      expect(CLEAR_UNDO_TOAST_MS).toBeGreaterThanOrEqual(10_000);
    });

    it("되돌리기 re-saves the previous devices, restores the list and toasts 되돌렸습니다", async () => {
      const previous = list({ devices: [{ id: 3, name: "Lobby", note: "1F" }, { id: 7, name: "Door", note: null }] });
      mockClear.mockResolvedValue(undefined);
      mockSave.mockResolvedValue(previous);
      useSavedDevicesStore.setState({ list: previous });
      await useSavedDevicesStore.getState().clear();

      undoAction()!.onClick();
      await vi.waitFor(() => expect(useSavedDevicesStore.getState().list).toEqual(previous));

      expect(mockSave).toHaveBeenCalledWith(previous.devices, "undo");
      expect(useToastStore.getState().toasts.map((t) => t.message)).toContain("되돌렸습니다");
      expect(useSavedDevicesStore.getState().pendingUndo).toBeNull();
    });

    it("keeps the list cleared without an unhandled rejection when the undo save fails", async () => {
      mockClear.mockResolvedValue(undefined);
      mockSave.mockRejectedValue(new Error("disk full"));
      useSavedDevicesStore.setState({ list: list() });
      await useSavedDevicesStore.getState().clear();

      undoAction()!.onClick();
      await vi.waitFor(() => expect(useSavedDevicesStore.getState().saving).toBe(false));

      expect(mockSave).toHaveBeenCalledTimes(1);
      expect(useSavedDevicesStore.getState().list).toBeNull();
    });

    it("on failure keeps the list, resolves { ok: false } and adds no toast of its own", async () => {
      // The real `ipc/invoke.ts` wrapper toasts and rethrows — mimic both halves.
      mockClear.mockImplementation(async () => {
        useToastStore.getState().show("저장 목록을 지우지 못했습니다", { variant: "error" });
        throw new Error("permission denied");
      });
      useSavedDevicesStore.setState({ list: list() });

      const result = await useSavedDevicesStore.getState().clear();

      expect(result).toEqual({ ok: false });
      expect(useSavedDevicesStore.getState().list).toEqual(list());
      expect(useSavedDevicesStore.getState().pendingUndo).toBeNull();
      const toasts = useToastStore.getState().toasts;
      expect(toasts).toHaveLength(1);
      expect(toasts[0].variant).toBe("error");
    });

    it("a newer save invalidates the pending undo: its toast goes and a stale click does nothing", async () => {
      mockClear.mockResolvedValue(undefined);
      mockSave.mockResolvedValue(list({ devices: [{ id: 9, name: "New", note: null }] }));
      useSavedDevicesStore.setState({ list: list() });
      await useSavedDevicesStore.getState().clear();
      const staleUndo = undoAction()!;

      await useSavedDevicesStore.getState().saveEdited([{ id: 9, name: "New", note: null }]);
      expect(useToastStore.getState().toasts.some((t) => t.action)).toBe(false);
      mockSave.mockClear();

      staleUndo.onClick();
      await Promise.resolve();

      expect(mockSave).not.toHaveBeenCalled();
      expect(useSavedDevicesStore.getState().list?.devices[0].id).toBe(9);
    });

    it("a newer clear invalidates the older undo", async () => {
      mockClear.mockResolvedValue(undefined);
      useSavedDevicesStore.setState({ list: list() });
      await useSavedDevicesStore.getState().clear();
      const staleUndo = undoAction()!;

      await useSavedDevicesStore.getState().clear();
      staleUndo.onClick();
      await Promise.resolve();

      expect(mockSave).not.toHaveBeenCalled();
    });

    it("offers no 되돌리기 when there was no list to clear", async () => {
      mockClear.mockResolvedValue(undefined);

      await useSavedDevicesStore.getState().clear();

      const toasts = useToastStore.getState().toasts;
      expect(toasts).toHaveLength(1);
      expect(toasts[0].action).toBeUndefined();
    });
  });
});
