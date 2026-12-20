import { create } from "zustand";
import {
  allowPhoneFirewall,
  changePhoneSettings,
  enterPhoneWifi,
  forgetPhoneWifi,
  getPhoneSession,
  getPhoneStatus,
  readPhoneWifi,
  startPhoneUpload,
  stopPhoneUpload,
  type Elevation,
  type ElevationResult,
  type WallpaperPhoneSettings,
  type WallpaperPhoneStatus,
} from "@/ipc/wallpaperPhone";
import { wallpaperErrorCode } from "@/ipc/wallpaper";

export type PhoneOperation = "check" | "start" | "stop" | "firewall" | "readWifi" | "wifi" | "settings";

const ERROR_KEYS: Record<string, string> = {
  NO_NETWORK: "Wallpaper_Net_None",
  PORT_IN_USE: "Wallpaper_Net_PortInUse",
  ELEVATION_BUSY: "Wallpaper_Elev_InFlight",
};
const OPERATION_ERROR_KEYS: Record<PhoneOperation, string> = {
  check: "Wallpaper_Phone_Error_Check",
  start: "Wallpaper_Phone_Error_Start",
  stop: "Wallpaper_Phone_Error_Start",
  firewall: "Wallpaper_Phone_Error_Check",
  readWifi: "Wallpaper_Phone_Error_Check",
  wifi: "Wallpaper_Wifi_Manual_Invalid",
  settings: "Wallpaper_Phone_Error_Settings",
};

/** Whether phones get through, so that the upload server may be open. */
export function firewallOpen({ firewall }: WallpaperPhoneStatus): boolean {
  return firewall.state === "allowed" || firewall.state === "off";
}

interface WallpaperPhoneState {
  /** `null` until the first check. */
  status: WallpaperPhoneStatus | null;
  /** When `status` was read. */
  checkedAt: Date | null;
  busy: PhoneOperation | null;
  error: { messageKey: string; detail: string } | null;
  /** How the last UAC prompts went, only to choose the words: kept in memory until the panel closes. */
  prompt: { task: "firewall" | "wifi"; result: ElevationResult; refusals: number } | null;
  /** The user pressed 업로드 중지: do not open the server again by itself. */
  stopped: boolean;
  /** The live check; opens the upload server (or keeps the one that runs) as soon as the firewall allows it. */
  check: () => Promise<void>;
  /** Just the session, after Rust said it moved on. */
  readSession: () => Promise<void>;
  allowFirewall: () => Promise<void>;
  readWifi: () => Promise<void>;
  restart: () => Promise<void>;
  stop: () => Promise<void>;
  /** Resolves to whether the network was taken. */
  enterWifi: (wifi: { ssid: string; password: string; hidden: boolean }) => Promise<boolean>;
  forgetWifi: () => Promise<void>;
  changeSettings: (change: WallpaperPhoneSettings) => Promise<boolean>;
  clearError: () => void;
  /** The panel closed: forget what is only about this visit. The server keeps running. */
  leave: () => void;
}

/** The phone upload panel. Everything shown is Rust's last answer; one command runs at a time. */
export const useWallpaperPhoneStore = create<WallpaperPhoneState>((set, get) => {
  const take = (status: WallpaperPhoneStatus) => set({ status, checkedAt: new Date() });

  /** The check in flight. Clicking into the window from another one starts it just before the click lands. */
  let checking: Promise<unknown> = Promise.resolve();

  const run = async (operation: PhoneOperation, command: () => Promise<void>): Promise<boolean> => {
    if (get().busy === "check" && operation !== "check") {
      await checking;
    }
    if (get().busy) {
      return false;
    }
    // A check only replaces an old error once it knows better, so that the panel does not flicker.
    set(operation === "check" ? { busy: operation } : { busy: operation, error: null });
    try {
      await command();
      set({ error: null });
      return true;
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      const messageKey = ERROR_KEYS[wallpaperErrorCode(detail) ?? ""] ?? OPERATION_ERROR_KEYS[operation];
      set({ error: { messageKey, detail } });
      return false;
    } finally {
      set({ busy: null });
    }
  };

  /** Takes `status`; with the firewall open, also makes sure the server runs — unless the user or time ended it. */
  const takeAndServe = async (status: WallpaperPhoneStatus) => {
    take(status);
    const ended = get().stopped || status.session?.phase.kind === "expired";
    if (status.supported && firewallOpen(status) && !ended) {
      take(await startPhoneUpload(false));
    }
  };

  const elevate = (task: "firewall" | "wifi", prompt: () => Promise<Elevation>) =>
    run(task === "firewall" ? "firewall" : "readWifi", async () => {
      const { result, status } = await prompt();
      const refused = result.kind === "cancelled" || result.kind === "blocked";
      const refusals = refused ? (get().prompt?.refusals ?? 0) + 1 : 0;
      set({ prompt: { task, result, refusals } });
      await takeAndServe(status);
    });

  return {
    status: null,
    checkedAt: null,
    busy: null,
    error: null,
    prompt: null,
    stopped: false,
    check: async () => {
      if (get().busy) {
        return;
      }
      const check = run("check", async () => takeAndServe(await getPhoneStatus()));
      checking = check;
      await check;
    },
    readSession: async () => {
      const session = await getPhoneSession().catch(() => undefined);
      const { status } = get();
      if (session !== undefined && status) {
        set({ status: { ...status, session } });
      }
    },
    allowFirewall: async () => {
      await elevate("firewall", allowPhoneFirewall);
    },
    readWifi: async () => {
      await elevate("wifi", readPhoneWifi);
    },
    restart: async () => {
      await run("start", async () => {
        const status = await getPhoneStatus();
        take(status);
        if (firewallOpen(status)) {
          take(await startPhoneUpload(true));
        }
        set({ stopped: false });
      });
    },
    stop: async () => {
      await run("stop", async () => {
        set({ stopped: true });
        take(await stopPhoneUpload());
      });
    },
    enterWifi: (wifi) => run("wifi", async () => take(await enterPhoneWifi(wifi))),
    forgetWifi: async () => {
      await run("settings", async () => take(await forgetPhoneWifi()));
    },
    changeSettings: (change) => run("settings", async () => takeAndServe(await changePhoneSettings(change))),
    clearError: () => set({ error: null }),
    leave: () => set({ prompt: null, stopped: false, error: null }),
  };
});
