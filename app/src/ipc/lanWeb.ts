import { invoke } from "@tauri-apps/api/core";

export interface LanWebSettings { enabled: boolean; pcNumber: number; adapter: string | null; allAdapters: boolean; customPort: number | null; instanceId: string; }
export type LanWebRole = "staff" | "admin";
export interface LanWebStatus { phase: string; port: number | null; addresses: string[]; fallbackFrom: number | null; error: string | null; }
export interface LanWebSession { id: string; role: LanWebRole; label: string; expiresAt: string; }
export type LanWebFirewall = { state: "allowed" | "missing" | "off" } | { state: "blocked"; rules: string[] } | { state: "stale"; reason?: string } | { state: "unknown"; detail: string };
export interface LanWebSnapshot { status: LanWebStatus; settings: LanWebSettings; auth: { staff: { kind: "pin" | "text"; length: number; changedAt: string } | null; admin: { kind: "pin" | "text"; length: number; changedAt: string } | null }; peers: Array<{ pc: number; ip: string; online: boolean }>; adapters: Array<{ name: string; address: string }>; firewall: LanWebFirewall; lockouts: Array<{ ip: string; role: LanWebRole; until: string }>; audit: Array<{ ts: string; event: string }>; urls: { primary: string; ip: string }; qr: { primarySvg?: string; ipSvg?: string }; }
export const lanWebStatus = () => invoke<LanWebSnapshot>("lan_web_status");
export const lanWebConfigure = (settings: LanWebSettings) => invoke<LanWebStatus>("lan_web_configure", { settings });
export const lanWebFirewall = (allow: boolean) => invoke("lan_web_firewall", { allow });
export const lanWebSetPassword = (role: LanWebRole, secret: string) => invoke("lan_web_set_password", { role, secret });
export const lanWebSessions = () => invoke<LanWebSession[]>("lan_web_sessions");
export const lanWebEndSession = (id: string | null) => invoke<void>("lan_web_end_session", { id });
export const lanWebProbePcNumber = (number: number) => invoke<{ free: boolean; suggested?: number; conflict?: { ip: string } }>("lan_web_probe_pc_number", { number });
export const lanWebClearLockout = (ip: string, role: LanWebRole) => invoke<boolean>("lan_web_clear_lockout", { ip, role });
export const lanWebAudit = () => invoke<Array<{ ts: string; event: string }>>("lan_web_audit");
