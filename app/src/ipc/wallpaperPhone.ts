import { invoke } from "@tauri-apps/api/core";
import { hasTauriBackend } from "./app";
import type { WallpaperFitModeDto } from "./WallpaperFitModeDto";
import type { WallpaperStatusDto } from "./WallpaperStatusDto";

/*
 * The phone upload panel (설정 › 바탕화면), `commands/wallpaper_phone.rs`. Bare `invoke`: the panel shows failures
 * inline, worded by `wallpaperErrorCode`. The types mirror `acc_wallpaper::phone` and `acc_winperm`.
 */

export type FirewallStatus =
  | { state: "allowed" | "off" | "missing" }
  | { state: "blocked"; rules: string[] }
  | { state: "stale"; reason: "path" | "port" | "shape" }
  | { state: "unknown"; detail: string };

export interface NetworkAdapter {
  /** The connection's name in Windows. */
  name: string;
  kind: "ethernet" | "wifi" | "other";
  address: string;
}

export type WifiStatus =
  | {
      state: "ready";
      ssid: string;
      security: "open" | "wep" | "wpa" | "wpa2" | "wpa3" | "enterprise";
      /** `windows`: no administrator needed; `session`: not saved, gone when the session ends. */
      source: "windows" | "saved" | "session";
      manual: boolean;
      /** The network changed in Windows since the password was read. */
      stale: boolean;
      svg: string;
    }
  | { state: "locked" | "enterprise"; ssid: string }
  | { state: "wired" }
  | { state: "unavailable"; detail: string };

export type SessionPhase =
  | { kind: "waiting" | "connected" | "receiving" | "composing" | "expired" | "stopped" }
  | { kind: "editing"; count: number }
  | { kind: "applied"; at: string; count: number }
  | { kind: "failed"; detail: string };

export interface UploadSession {
  url: string;
  qrSvg: string;
  startedAt: string;
  expiresAt: string;
  phase: SessionPhase;
}

export interface WallpaperPhoneStatus {
  supported: boolean;
  firewall: FirewallStatus;
  /** PowerShell for an administrator of a PC that refuses the UAC prompt. */
  firewallCommand: string;
  port: number;
  adapters: NetworkAdapter[];
  /** Name of the adapter in use. */
  adapter: string | null;
  wifi: WifiStatus;
  saveWifiPassword: boolean;
  session: UploadSession | null;
}

/** How a UAC prompt ended. Never stored, by Rust or here. */
export type ElevationResult =
  | { kind: "done" | "cancelled" | "blocked" | "helperMissing" }
  | { kind: "failed"; detail: string };

export interface Elevation {
  result: ElevationResult;
  status: WallpaperPhoneStatus;
}

export interface WallpaperPhoneSettings {
  port?: number;
  adapter?: string;
  saveWifiPassword?: boolean;
}

/** Payload of `WALLPAPER_APPLIED_EVENT`. */
export interface WallpaperApplied {
  status: WallpaperStatusDto;
  count: number;
  /** The photo from before; `null`: undo restores the backup. */
  undo: { path: string; fit: WallpaperFitModeDto } | null;
}

const UNSUPPORTED: WallpaperPhoneStatus = {
  supported: false,
  firewall: { state: "unknown", detail: "" },
  firewallCommand: "",
  port: 48123,
  adapters: [],
  adapter: null,
  wifi: { state: "wired" },
  saveWifiPassword: true,
  session: null,
};

/**
 * Without a backend there is nothing to upload to. The dev server plays a pretend PC instead, so every state of the
 * panel can be looked at in a browser (`wallpaperPhone.sim.ts`); production builds do not contain it.
 */
async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  if (hasTauriBackend()) {
    return invoke<T>(command, args);
  }
  if (import.meta.env.DEV) {
    const { simulate } = await import("./wallpaperPhone.sim");
    return simulate(command, args) as T;
  }
  return (command === "wallpaper_phone_session" ? null : UNSUPPORTED) as T;
}

export const getPhoneStatus = () => call<WallpaperPhoneStatus>("wallpaper_phone_status");

export const getPhoneSession = () => call<UploadSession | null>("wallpaper_phone_session");

/** Opens the upload server once the firewall allows it; a live session stays unless `restart`. */
export const startPhoneUpload = (restart: boolean) =>
  call<WallpaperPhoneStatus>("wallpaper_phone_start", { restart });

export const stopPhoneUpload = () => call<WallpaperPhoneStatus>("wallpaper_phone_stop");

/** One UAC prompt; waits for it. */
export const allowPhoneFirewall = () => call<Elevation>("wallpaper_phone_allow_firewall");

/** One UAC prompt; waits for it. */
export const readPhoneWifi = () => call<Elevation>("wallpaper_phone_read_wifi");

export const enterPhoneWifi = (wifi: { ssid: string; password: string; hidden: boolean }) =>
  call<WallpaperPhoneStatus>("wallpaper_phone_enter_wifi", wifi);

export const revealPhoneWifi = () => call<string | null>("wallpaper_phone_reveal_wifi");

export const forgetPhoneWifi = () => call<WallpaperPhoneStatus>("wallpaper_phone_forget_wifi");

export const changePhoneSettings = (change: WallpaperPhoneSettings) =>
  call<WallpaperPhoneStatus>("wallpaper_phone_change_settings", { change });
