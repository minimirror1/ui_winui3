import { useEffect, type Dispatch } from "react";
import { useTranslation } from "react-i18next";
import type { SavedDeviceDto } from "@/ipc/SavedDeviceDto";
import { resolveDeviceDisplayName } from "@/lib/deviceName";
import { useSavedDevicesStore } from "@/stores/savedDevicesStore";
import type { WizardEvent, WizardState } from "./machine";

type Translate = (key: string, options?: Record<string, unknown>) => string;

/** A new objet's suggested name: the device's real saved-list name, else "장치 {id}". */
export function defaultNewObjectName(id: number, saved: readonly SavedDeviceDto[], t: Translate): string {
  return resolveDeviceDisplayName({ id, savedName: saved.find((device) => device.id === id)?.name }, t);
}

/**
 * Gives every "새로 만들기" row without a name its default once the saved-devices list is loaded —
 * new rows, and rows from progress saved before the name field existed.
 */
export function useNewNameDefaults(state: WizardState, dispatch: Dispatch<WizardEvent>): void {
  const { t } = useTranslation();
  const savedList = useSavedDevicesStore((s) => s.list);
  const loaded = useSavedDevicesStore((s) => s.loaded);
  const load = useSavedDevicesStore((s) => s.load);
  const missing = Object.entries(state.devices.rows)
    .filter(([, row]) => row.target.kind === "create" && row.newName === undefined)
    .map(([id]) => id)
    .join(",");

  useEffect(() => {
    if (missing === "") {
      return;
    }
    if (!loaded) {
      void load();
      return;
    }
    const names: Record<string, string> = {};
    for (const id of missing.split(",")) {
      names[id] = defaultNewObjectName(Number(id), savedList?.devices ?? [], t);
    }
    dispatch({ type: "DEVICE_NEW_NAME_DEFAULTS", names });
  }, [missing, loaded, savedList, load, t, dispatch]);
}
