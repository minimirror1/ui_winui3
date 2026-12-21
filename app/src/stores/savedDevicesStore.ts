import { create } from "zustand";
import { savedDevicesClear, savedDevicesLoad, savedDevicesSave } from "@/ipc/savedDevices";
import { useToastStore } from "@/stores/toastStore";
import i18n from "@/i18n";
import { applyObjetNamesToSavedDevices, type ObjetNameEntry } from "@/lib/savedDeviceNames";
import { isStructuredName } from "@/lib/savedDeviceNameFormat";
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
   * What the most recent `clear()` or `saveFromScan()` replaced, while its 되돌리기 toast is still
   * valid. Any newer save or clear replaces it with `null` (and dismisses that toast), so Undo never
   * resurrects a list over something the operator saved afterwards.
   */
  pendingUndo: UndoSlot | null;
  load: () => Promise<void>;
  /**
   * 검색 결과를 저장 목록으로 저장 — ids/names from the grid; for ids already saved, notes are kept, and
   * so is a name that follows the three-part rule (`isStructuredName`). Offers 되돌리기.
   */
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

interface UndoSlot {
  /** `null` = there was no list, so Undo deletes the file again. */
  devices: SavedDeviceDto[] | null;
  toastId: number;
}

/** Long enough to notice the toast and reach 되돌리기, short of sticky (ux-research-2026-11-30 §5). */
export const CLEAR_UNDO_TOAST_MS = 10_000;
export const SAVE_FROM_SCAN_UNDO_TOAST_MS = 10_000;

/** For tests: `useSavedDevicesStore.setState(savedDevicesInitialState)` between cases. */
export const savedDevicesInitialState = {
  list: null as SavedDeviceListDto | null,
  loaded: false,
  loadError: null as string | null,
  saving: false,
  pendingUndo: null as UndoSlot | null,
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
    if (!get().loaded) {
      await get().load();
    }
    const { list: previous, loadError, pendingUndo } = get();
    const saved = new Map((previous?.devices ?? []).map((device) => [device.id, device]));
    const next: SavedDeviceDto[] = devices.map((device) => {
      const existing = saved.get(device.id);
      return {
        id: device.id,
        name: existing && isStructuredName(existing.name) ? existing.name : device.name,
        note: existing?.note ?? null,
      };
    });

    // A save that changes nothing keeps the earlier 되돌리기 (also if the write fails); replacing it
    // with "restore what is already saved" would lose the original list on a second click.
    const kept = previous && isSameDevices(previous.devices, next) ? pendingUndo : null;
    if (!kept) {
      invalidateUndo();
    }
    set({ saving: true });
    try {
      const list = await savedDevicesSave(next);
      set({ list, loadError: null });
      const message = i18n.t("SavedDevices_Toast_Saved", { count: list.devices.length });
      // An unreadable file has no known previous content to go back to.
      if (loadError !== null) {
        useToastStore.getState().show(message, { variant: "success" });
      } else {
        const restore = kept ? kept.devices : (previous?.devices ?? null);
        showUndoToast(message, restore, SAVE_FROM_SCAN_UNDO_TOAST_MS);
      }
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
    if (!previous) {
      useToastStore.getState().show(i18n.t("SavedDevices_Toast_Cleared"), { variant: "success" });
      return { ok: true };
    }
    showUndoToast(i18n.t("SavedDevices_Toast_Cleared"), previous.devices, CLEAR_UNDO_TOAST_MS);
    return { ok: true };
  },
}));

/** `next` is trimmed like the backend does on write; both lists are in id order. */
function isSameDevices(saved: SavedDeviceDto[], next: SavedDeviceDto[]) {
  return (
    saved.length === next.length &&
    saved.every(
      (device, i) =>
        device.id === next[i].id && device.name === next[i].name.trim() && device.note === next[i].note,
    )
  );
}

/** A success toast with 되돌리기, which puts `devices` back (`null` = back to no list). */
function showUndoToast(message: string, devices: SavedDeviceDto[] | null, durationMs: number) {
  // Two writes in flight at once: drop the slot the earlier one left before adding this one.
  invalidateUndo();
  const slot: UndoSlot = { devices, toastId: -1 };
  slot.toastId = useToastStore.getState().show(message, {
    variant: "success",
    durationMs,
    action: { label: i18n.t("SavedDevices_Undo"), onClick: () => void undo(slot) },
  });
  useSavedDevicesStore.setState({ pendingUndo: slot });
}

/** A newer write makes the pending Undo stale — drop the slot and its toast. */
function invalidateUndo() {
  const slot = useSavedDevicesStore.getState().pendingUndo;
  if (slot) {
    useToastStore.getState().dismiss(slot.toastId);
    useSavedDevicesStore.setState({ pendingUndo: null });
  }
}

async function undo(slot: UndoSlot) {
  if (useSavedDevicesStore.getState().pendingUndo !== slot) {
    return;
  }
  useSavedDevicesStore.setState({ pendingUndo: null, saving: true });
  try {
    let list: SavedDeviceListDto | null = null;
    if (slot.devices) {
      list = await savedDevicesSave(slot.devices, "undo");
    } else {
      await savedDevicesClear("undo");
    }
    useSavedDevicesStore.setState({ list, loadError: null });
    useToastStore.getState().show(i18n.t("SavedDevices_Toast_Restored"), { variant: "success" });
  } catch {
    // `ipc/invoke.ts` already showed the error toast; the list stays as it is.
  } finally {
    useSavedDevicesStore.setState({ saving: false });
  }
}
