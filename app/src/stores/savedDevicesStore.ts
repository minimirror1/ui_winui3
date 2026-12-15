import { create } from "zustand";
import { savedDevicesClear, savedDevicesLoad, savedDevicesSave } from "@/ipc/savedDevices";
import { useToastStore } from "@/stores/toastStore";
import i18n from "@/i18n";
import { applyObjetNamesToSavedDevices, type ObjetNameEntry } from "@/lib/savedDeviceNames";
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
  /**
   * The list the most recent `clear()` removed, while its 되돌리기 toast is still valid. Any newer
   * save or clear replaces it with `null` (and dismisses that toast), so Undo never resurrects a
   * list over something the operator saved afterwards.
   */
  lastCleared: ClearedSlot | null;
  load: () => Promise<void>;
  /** 검색 결과를 저장 목록으로 저장 — ids/names from the grid; notes for ids already saved are kept. */
  saveFromScan: (devices: DeviceDto[]) => Promise<void>;
  /** Editor submit. */
  saveEdited: (devices: SavedDeviceDto[]) => Promise<void>;
  /**
   * Server wizard: write linked objet names into the list (`applyObjetNamesToSavedDevices`). Loads
   * the file first when needed and skips an unreadable one rather than overwrite it. Never
   * rejects — a failed write is already toasted by `ipc/invoke.ts` and must not fail the wizard.
   */
  applyObjetNames: (entries: readonly ObjetNameEntry[]) => Promise<void>;
  /**
   * Deletes the file. Never rejects: on failure `ipc/invoke.ts` has already shown the one error
   * toast, the list is kept and `{ ok: false }` comes back.
   */
  clear: () => Promise<{ ok: boolean }>;
}

interface ClearedSlot {
  devices: SavedDeviceDto[];
  toastId: number;
}

/** Long enough to notice the toast and reach 되돌리기, short of sticky (ux-research-2026-11-30 §5). */
export const CLEAR_UNDO_TOAST_MS = 10_000;

/** For tests: `useSavedDevicesStore.setState(savedDevicesInitialState)` between cases. */
export const savedDevicesInitialState = {
  list: null as SavedDeviceListDto | null,
  loaded: false,
  loadError: null as string | null,
  saving: false,
  lastCleared: null as ClearedSlot | null,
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

    invalidateUndo();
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
    invalidateUndo();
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

  applyObjetNames: async (entries) => {
    if (!get().loaded) {
      await get().load();
    }
    const { list, loadError } = get();
    if (loadError !== null) {
      return;
    }
    const next = applyObjetNamesToSavedDevices(list?.devices ?? [], entries);
    if (!next) {
      return;
    }
    invalidateUndo();
    set({ saving: true });
    try {
      const saved = await savedDevicesSave(next);
      set({ list: saved, loadError: null });
    } catch {
      // `ipc/invoke.ts` already showed the error toast; the wizard's own result stands.
    } finally {
      set({ saving: false });
    }
  },

  clear: async () => {
    invalidateUndo();
    const previous = get().list;
    try {
      await savedDevicesClear();
    } catch {
      // `ipc/invoke.ts` already showed the friendly error toast — keep the list as it was.
      return { ok: false };
    }
    set({ list: null, loadError: null });
    const toasts = useToastStore.getState();
    if (!previous) {
      toasts.show(i18n.t("SavedDevices_Toast_Cleared"), { variant: "success" });
      return { ok: true };
    }
    const slot: ClearedSlot = { devices: previous.devices, toastId: -1 };
    slot.toastId = toasts.show(i18n.t("SavedDevices_Toast_Cleared"), {
      variant: "success",
      durationMs: CLEAR_UNDO_TOAST_MS,
      action: { label: i18n.t("SavedDevices_Undo"), onClick: () => void undoClear(slot) },
    });
    set({ lastCleared: slot });
    return { ok: true };
  },
}));

/** A newer write makes the pending Undo stale — drop the slot and its toast. */
function invalidateUndo() {
  const slot = useSavedDevicesStore.getState().lastCleared;
  if (slot) {
    useToastStore.getState().dismiss(slot.toastId);
    useSavedDevicesStore.setState({ lastCleared: null });
  }
}

async function undoClear(slot: ClearedSlot) {
  if (useSavedDevicesStore.getState().lastCleared !== slot) {
    return;
  }
  useSavedDevicesStore.setState({ lastCleared: null, saving: true });
  try {
    const list = await savedDevicesSave(slot.devices);
    useSavedDevicesStore.setState({ list, loadError: null });
    useToastStore.getState().show(i18n.t("SavedDevices_Toast_Restored"), { variant: "success" });
  } catch {
    // `ipc/invoke.ts` already showed the error toast; the list stays cleared.
  } finally {
    useSavedDevicesStore.setState({ saving: false });
  }
}
