import { useTranslation } from "react-i18next";
import { useBackendSettingsStore } from "@/stores/backendSettingsStore";
import { useSavedDevicesStore } from "@/stores/savedDevicesStore";
import { linkedObjetName, resolveDeviceDisplayName } from "./deviceName";

/** [`resolveDeviceDisplayName`] fed from the saved-devices and backend-settings stores. */
export function useDeviceDisplayName(id: number, liveName?: string | null): string {
  const { t } = useTranslation();
  const savedName = useSavedDevicesStore((state) => state.list?.devices.find((device) => device.id === id)?.name ?? null);
  const objetName = useBackendSettingsStore((state) =>
    linkedObjetName(id, state.deviceObjectMappings, state.serverObjects),
  );
  return resolveDeviceDisplayName({ id, savedName, objetName, liveName }, t);
}
