import i18n from "@/i18n";
import { useTauriEvent } from "@/lib/useTauriEvent";
import { useToastStore } from "@/stores/toastStore";

interface CommandEvent {
  actor: { kind: "pc" | "web"; role?: "staff" | "admin"; label?: string };
  action: string;
  deviceId?: number;
  ok: boolean;
}

export function useLanWebEvents() {
  useTauriEvent<CommandEvent>("lan-web://command", (event) => {
    if (event.actor.kind !== "web" || !event.ok) return;
    const actor = `${i18n.t(event.actor.role === "admin" ? "LanWeb_Admin" : "LanWeb_Staff")} ${event.actor.label ?? ""}`;
    // Admin actions without a known label (relay unlock, session end, ...) stay in the audit log only.
    if (!i18n.exists(`LanWeb_${event.action}`) && event.action !== "stopAll") return;
    const key = event.action === "stopAll" ? "LanWeb_StopToast" : event.deviceId == null ? "LanWeb_AdminToast" : "LanWeb_CommandToast";
    useToastStore.getState().show(i18n.t(key, { actor, id: event.deviceId, action: i18n.t(`LanWeb_${event.action}`) }));
  });
}
