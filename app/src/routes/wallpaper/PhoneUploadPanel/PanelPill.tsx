import { useTranslation } from "react-i18next";
import { CircleCheck, CircleX, Loader2, ShieldAlert } from "lucide-react";
import { cn } from "@/lib/cn";
import type { WallpaperPhoneStatus } from "@/ipc/wallpaperPhone";
import { firewallOpen, useWallpaperPhoneStore } from "@/stores/wallpaperPhoneStore";

type Tone = "neutral" | "busy" | "caution" | "danger" | "active" | "success";

const TONES: Record<Tone, string> = {
  neutral: "border border-border-strong text-muted-foreground",
  busy: "border border-border-strong text-muted-foreground",
  caution: "bg-[var(--conn-caution-bg)] text-[var(--conn-caution-fg)]",
  danger: "bg-[var(--relay-power-off-bg)] text-[var(--relay-power-off-fg)]",
  active: "bg-[var(--ops-override-subtle)] text-[var(--tone-active)]",
  success: "bg-[var(--conn-success-bg)] text-[var(--conn-success-fg)]",
};

interface Pill {
  tone: Tone;
  key: string;
  count?: number;
}

function sessionPill({ session }: WallpaperPhoneStatus): Pill | null {
  switch (session?.phase.kind) {
    case "waiting":
      return { tone: "active", key: "Wallpaper_Status_QrActive" };
    case "connected":
      return { tone: "active", key: "Wallpaper_Status_Connected" };
    case "editing":
      return { tone: "active", key: "Wallpaper_Status_Editing", count: session.phase.count };
    case "receiving":
    case "composing":
      return { tone: "busy", key: "Wallpaper_Status_Composing" };
    case "applied":
      return { tone: "success", key: "Wallpaper_Status_Applied" };
    case "failed":
      return { tone: "danger", key: "Wallpaper_Status_Failed" };
    case "expired":
      return { tone: "neutral", key: "Wallpaper_Status_Expired" };
    default:
      return null;
  }
}

function usePill(): Pill {
  const { status, busy, error, prompt, stopped } = useWallpaperPhoneStore();
  const checking: Pill = { tone: "busy", key: "Wallpaper_Status_Checking" };
  if (busy === "firewall" || busy === "readWifi") {
    return { tone: "busy", key: "Wallpaper_Status_Elevating" };
  }
  if (!status) {
    return error ? { tone: "caution", key: "Wallpaper_Status_NotOpen" } : checking;
  }
  if (!status.supported) {
    return { tone: "neutral", key: "Wallpaper_Status_Unsupported" };
  }
  if (!firewallOpen(status)) {
    return prompt?.task === "firewall" && prompt.result.kind === "blocked"
      ? { tone: "danger", key: "Wallpaper_Status_Blocked" }
      : { tone: "caution", key: "Wallpaper_Status_FwRequired" };
  }
  return (
    sessionPill(status) ??
    (stopped
      ? { tone: "neutral", key: "Wallpaper_Status_Stopped" }
      : error
        ? { tone: "caution", key: "Wallpaper_Status_NotOpen" }
        : checking)
  );
}

/** The panel's state in a few words, announced when it changes. */
export function PanelPill() {
  const { t } = useTranslation();
  const { tone, key, count } = usePill();
  return (
    <span role="status" className="shrink-0">
      <span
        className={cn(
          "inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-2 py-0.5 text-xs font-semibold",
          TONES[tone],
        )}
      >
        {tone === "busy" && <Loader2 size={12} aria-hidden="true" className="motion-safe:animate-spin" />}
        {tone === "caution" && <ShieldAlert size={12} aria-hidden="true" />}
        {tone === "danger" && <CircleX size={12} aria-hidden="true" />}
        {tone === "success" && <CircleCheck size={12} aria-hidden="true" />}
        {tone === "active" && <span aria-hidden="true" className="size-2 rounded-full bg-current" />}
        {t(key, { count })}
      </span>
    </span>
  );
}
