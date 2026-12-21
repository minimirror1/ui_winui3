import { invoke } from "@tauri-apps/api/core";

export interface LanWebSettings { enabled: boolean; pcNumber: number; adapter: string | null; allAdapters: boolean; customPort: number | null; instanceId: string; }
export interface LanWebStatus { phase: string; port: number | null; addresses: string[]; fallbackFrom: number | null; error: string | null; }
export interface LanWebSnapshot { status: LanWebStatus; settings: LanWebSettings; auth: { staff: { kind: string } | null; admin: { kind: string } | null }; }
export interface LanWebSession { id: string; role: "staff" | "admin"; label: string; expiresAt: string; }
export const lanWebStatus = () => invoke<LanWebSnapshot>("lan_web_status");
export const lanWebConfigure = (settings: LanWebSettings) => invoke<LanWebStatus>("lan_web_configure", { settings });
export const lanWebFirewall = (allow: boolean) => invoke("lan_web_firewall", { allow });
export const lanWebSetPassword = (role: "staff" | "admin", secret: string) => invoke("lan_web_set_password", { role, secret });
export const lanWebSessions = () => invoke<LanWebSession[]>("lan_web_sessions");
export const lanWebEndSession = (id: string | null) => invoke<void>("lan_web_end_session", { id });
