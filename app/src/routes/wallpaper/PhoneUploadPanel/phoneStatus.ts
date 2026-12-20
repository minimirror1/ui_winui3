import type { TFunction } from "i18next";
import type { NetworkAdapter, SessionPhase } from "@/ipc/wallpaperPhone";

/** Photos are on their way: the session must not be changed under them. */
export function isReceiving(phase: SessionPhase | undefined): boolean {
  return phase?.kind === "receiving" || phase?.kind === "composing";
}

/** `이더넷`, `Wi‑Fi`, or the connection's own name in Windows. */
export function adapterLabel({ kind, name }: NetworkAdapter, t: TFunction): string {
  switch (kind) {
    case "ethernet":
      return t("Wallpaper_Adapter_Ethernet");
    case "wifi":
      return "Wi‑Fi";
    case "other":
      return name;
  }
}
