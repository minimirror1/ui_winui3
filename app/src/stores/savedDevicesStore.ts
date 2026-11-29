import { create } from "zustand";
import { savedDevicesClear, savedDevicesLoad, savedDevicesSave } from "@/ipc/savedDevices";
import { useToastStore } from "@/stores/toastStore";
import i18n from "@/i18n";
import type { DeviceDto } from "@/ipc/DeviceDto";
import type { SavedDeviceDto } from "@/ipc/SavedDeviceDto";
import type { SavedDeviceListDto } from "@/ipc/SavedDeviceListDto";

interface SavedDevicesState {
  /** `null` = no file (or not loaded yet). */
  list: SavedDeviceListDto | null;
  loaded: boolean;
  /** Set when the file exists but could not be read (`docs/scan-saved-devices-plan.md` §2.5). */
  loadError: string | null;
  saving: boolean;
  load: () => Promise<void>;
  /** 검색 결과를 저장 목록으로 저장 — ids/names from the grid; notes for ids already saved are kept. */
  saveFromScan: (devices: DeviceDto[]) => Promise<void>;
  /** Editor submit. */
  saveEdited: (devices: SavedDeviceDto[]) => Promise<void>;
  clear: () => Promise<void>;
}

/** For tests: `useSavedDevicesStore.setState(savedDevicesInitialState)` between cases. */
export const savedDevicesInitialState = {
  list: null as SavedDeviceListDto | null,
  loaded: false,
  loadError: null as string | null,
  saving: false,
};

export const useSavedDevicesStore = create<SavedDevicesState>((set, get) => ({
  ...savedDevicesInitialState,

  load: async () => {
    try {
      const list = await savedDevicesLoad();
      set({ list, loaded: true, loadError: null });
    } catch (err) {
      set({
        list: null,
        loaded: true,
        loadError: err instanceof Error ? err.message : String(err),
      });
    }
  },

  saveFromScan: async (devices) => {
    const existingNotes = new Map((get().list?.devices ?? []).map((device) => [device.id, device.note]));
    const next: SavedDeviceDto[] = devices.map((device) => ({
      id: device.id,
      name: device.name,
      note: existingNotes.get(device.id) ?? null,
    }));

    set({ saving: true });
    try {
      const list = await savedDevicesSave(next);
      set({ list, loadError: null });
      useToastStore
        .getState()
        .show(i18n.t("SavedDevices_Toast_Saved", { count: list.devices.length }), { variant: "success" });
    } finally {
      set({ saving: false });
    }
  },

  saveEdited: async (devices) => {
    set({ saving: true });
    try {
      const list = await savedDevicesSave(devices);
      set({ list, loadError: null });
      useToastStore
        .getState()
        .show(i18n.t("SavedDevices_Toast_Saved", { count: list.devices.length }), { variant: "success" });
    } finally {
      set({ saving: false });
    }
  },

  clear: async () => {
    await savedDevicesClear();
    set({ list: null, loadError: null });
    useToastStore.getState().show(i18n.t("SavedDevices_Toast_Cleared"), { variant: "success" });
  },
}));
