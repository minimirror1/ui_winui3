import { useCallback, useEffect, useMemo, useState } from "react";
import { ExternalLink, Monitor, RefreshCw, ShieldCheck } from "lucide-react";
import { useTranslation } from "react-i18next";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { completedAtText, formatIsoDateTime, timeSpanToShortString } from "@/lib/format";
import { Field } from "./Field";
import { SETTINGS_CARD, SETTINGS_ROWS } from "./card";
import { lanWebClearLockout, lanWebConfigure, lanWebEndSession, lanWebFirewall, lanWebProbePcNumber, lanWebSessions, lanWebSetPassword, lanWebStatus, type LanWebRole, type LanWebSession, type LanWebSnapshot } from "@/ipc/lanWeb";

const roles: LanWebRole[] = ["staff", "admin"];
const pc = (number: number) => String(number).padStart(2, "0");

/** PC-only bootstrap and recovery surface. It never starts or changes wallpaper upload on 48123. */
export function LanWebTab() {
  const { t, i18n } = useTranslation();
  const [data, setData] = useState<LanWebSnapshot | null>(null);
  const [sessions, setSessions] = useState<LanWebSession[]>([]);
  const [message, setMessage] = useState("");
  const [passwordRole, setPasswordRole] = useState<LanWebRole | null>(null);
  const [kind, setKind] = useState<"pin" | "text">("pin");
  const [secret, setSecret] = useState("");
  const [confirm, setConfirm] = useState("");
  const [probe, setProbe] = useState<{ free: boolean; suggested?: number; conflict?: { ip: string } } | null>(null);
  // null = not edited, so the field follows the saved value. Only 적용 saves it: a save restarts the server.
  const [portDraft, setPortDraft] = useState<string | null>(null);
  const [applyingPort, setApplyingPort] = useState(false);
  const load = useCallback(async () => { try { const [snapshot, active] = await Promise.all([lanWebStatus(), lanWebSessions()]); setData(snapshot); setSessions(active); setMessage(""); } catch { setMessage(t("LanWeb_LoadFailed")); } }, [t]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { const timer = window.setInterval(() => setData((current) => current ? { ...current } : current), 1000); return () => window.clearInterval(timer); }, []);
  const save = async (patch: Partial<NonNullable<typeof data>["settings"]>) => { if (!data) return false; try { await lanWebConfigure({ ...data.settings, ...patch }); await load(); return true; } catch (error) { setMessage(String(error)); return false; } };
  const savedPort = data?.settings.customPort ?? null;
  const portText = portDraft ?? String(savedPort ?? "");
  const port = portText === "" ? null : Number(portText);
  const portValid = customPortValid(portText);
  const applyPort = async () => { setApplyingPort(true); if (await save({ customPort: port })) setPortDraft((current) => current === portText ? null : current); setApplyingPort(false); };
  const checkNumber = async () => { if (data) setProbe(await lanWebProbePcNumber(data.settings.pcNumber)); };
  const setPassword = async () => { if (!passwordRole || secret !== confirm) { setMessage(t("LanWeb_PasswordMismatch")); return; } try { await lanWebSetPassword(passwordRole, secret); closePasswordDialog(); await load(); } catch (error) { setMessage(String(error)); } };
  const closePasswordDialog = () => { setPasswordRole(null); setSecret(""); setConfirm(""); };
  const applySuggestion = async () => { if (!probe?.suggested || !data) return; if (window.confirm(t("LanWeb_PcNumber_ConfirmBody", { n: pc(probe.suggested) }))) await save({ pcNumber: probe.suggested }); };
  const fire = async () => { try { await lanWebFirewall(true); await load(); } catch (error) { setMessage(String(error)); } };
  const remaining = (until: string) => remainingText(Math.max(0, Date.parse(until) - Date.now()));
  const passwordValid = kind === "pin" ? /^\d{4,8}$/.test(secret) : [...secret].length >= 8 && [...secret].length <= 64;
  const statusLabel = useMemo(() => !data ? "-" : data.status.phase === "running" ? t("LanWeb_Status_Running", { port: data.status.port }) : t(`LanWeb_Status_${data.status.phase}`), [data, t]);
  const firewall = data?.firewall;
  return <div className="grid max-w-6xl grid-cols-1 items-start gap-6 xl:grid-cols-2">
    <section className={SETTINGS_CARD}><div className="flex items-center justify-between gap-3"><h2 className="flex items-center gap-2 text-sm font-semibold"><Monitor size={16}/>{t("LanWeb_Server_Title")}</h2><span className="rounded-full bg-muted px-2 py-1 text-xs">{statusLabel}</span></div><p className="mt-2 text-xs text-muted-foreground">{t("LanWeb_Enable_Desc")}</p>{message && <p role="alert" className="mt-2 text-sm text-destructive">{message}</p>}<div className={`mt-4 ${SETTINGS_ROWS}`}>
      <Field label={t("LanWeb_Enable")}><Switch checked={data?.settings.enabled ?? false} onCheckedChange={(enabled) => void save({ enabled })} aria-label={t("LanWeb_Enable")}/></Field>
      <Field label={t("LanWeb_PcNumber")} description={t("LanWeb_PcNumber_Desc")} htmlFor="lan-web-pc-number"><div className="flex gap-2"><Select id="lan-web-pc-number" value={String(data?.settings.pcNumber ?? 1)} onChange={(event) => void save({ pcNumber: Number(event.target.value) })}>{Array.from({ length: 99 }, (_, index) => <option key={index + 1} value={index + 1}>{pc(index + 1)}</option>)}</Select><Button variant="outline" onClick={() => void checkNumber()}>{t("LanWeb_PcNumber_Check")}</Button></div></Field>
      {probe && <p className={probe.free ? "text-xs text-[var(--conn-success-fg)]" : "text-xs text-destructive"}>{probe.free ? t("LanWeb_PcNumber_Free", { time: completedAtText(new Date(), i18n.language) }) : t("LanWeb_PcNumber_Taken", { n: pc(data?.settings.pcNumber ?? 1), ip: probe.conflict?.ip ?? "-", next: pc(probe.suggested ?? 1) })}{!probe.free && probe.suggested && <Button className="ml-2" variant="outline" onClick={() => void applySuggestion()}>{t("LanWeb_PcNumber_Apply", { next: pc(probe.suggested) })}</Button>}</p>}
      <Field label={t("LanWeb_Port")} description={t("LanWeb_Port_Desc")}><div className="flex gap-2"><input aria-label={t("LanWeb_CustomPort")} aria-invalid={!portValid} aria-describedby={portValid ? undefined : "lan-web-port-invalid"} className="w-28 rounded border bg-background px-2 py-1" inputMode="numeric" value={portText} onChange={(event) => setPortDraft(event.target.value)}/><Button variant="outline" pending={applyingPort} disabled={!data || !portValid || port === savedPort} onClick={() => void applyPort()}>{t("LanWeb_Port_Apply")}</Button></div></Field>
      {!portValid && <p id="lan-web-port-invalid" className="text-xs text-destructive">{t("LanWeb_Port_Invalid")}</p>}
      <Field label={t("LanWeb_Firewall")} description={firewallText(firewall, t)}><div><Button variant="outline" icon={<ShieldCheck size={14}/>} disabled={firewall?.state === "allowed" || firewall?.state === "off"} onClick={() => void fire()}>{t("LanWeb_Firewall_Allow")}</Button></div></Field>
      <Field label={t("LanWeb_Mdns")} description={t("LanWeb_Mdns_Desc", { ip: data?.status.addresses[0]?.replace("http://", "") ?? "-", adapter: data?.settings.adapter ?? t("LanWeb_AdapterDefault"), count: data?.peers.length ?? 0 })}><div><Button variant="outline" icon={<RefreshCw size={14}/>} onClick={() => void checkNumber()}>{t("LanWeb_Refresh")}</Button></div></Field>
    </div><p className="mt-4 text-xs text-muted-foreground">{t("LanWeb_WallpaperQr_Note")}</p></section>
    <section className={SETTINGS_CARD}><h2 className="text-sm font-semibold">{t("LanWeb_Access_Title")}</h2><Field label={t("LanWeb_Access_Adapter")} description={t("LanWeb_Access_AdapterDesc")}><Select aria-label={t("LanWeb_Access_Adapter")} value={data?.settings.allAdapters ? "all" : data?.settings.adapter ?? "default"} onChange={(event) => void save(event.target.value === "all" ? { allAdapters: true } : { allAdapters: false, adapter: event.target.value === "default" ? null : event.target.value })}><option value="default">{t("LanWeb_AdapterDefault")}</option><option value="all">{t("LanWeb_AdapterAll")}</option>{data?.adapters.map((adapter) => <option key={adapter.name} value={adapter.name}>{adapter.name} · {adapter.address}</option>)}</Select></Field><div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">{(["primary", "ip"] as const).map((address) => <div key={address} className="space-y-2"><p className="text-sm font-medium">{t(address === "primary" ? "LanWeb_Access_Primary" : "LanWeb_Access_Ip")}</p>{data?.qr?.[`${address}Svg`] ? <div className="w-36 bg-white p-2" dangerouslySetInnerHTML={{ __html: data.qr[`${address}Svg`] ?? "" }}/> : <p className="text-xs text-muted-foreground">{t("LanWeb_AccessWaiting")}</p>}<p className="break-all font-mono text-xs">{data?.urls[address] || "-"}</p><Button variant="outline" disabled={!data?.urls[address]} onClick={() => void navigator.clipboard?.writeText(data?.urls[address] ?? "")}>{t("LanWeb_Access_Copy")}</Button></div>)}</div><div className="mt-4 flex gap-2"><Button variant="outline" icon={<ExternalLink size={14}/>} disabled={!data?.status.port} onClick={() => void openUrl(`http://127.0.0.1:${data?.status.port}/`)}>{t("LanWeb_Access_OpenHere")}</Button><Button variant="outline" onClick={() => void load()}>{t("LanWeb_Refresh")}</Button></div><p className="mt-3 text-xs text-muted-foreground">{t("LanWeb_Access_OneQr")}</p><p className="mt-1 text-xs text-muted-foreground">{t("LanWeb_Access_LocalCaution", { n: pc(data?.settings.pcNumber ?? 1) })}</p></section>
    <section className={SETTINGS_CARD}><h2 className="text-sm font-semibold">{t("LanWeb_Password_Title")}</h2><p className="mt-2 text-xs text-muted-foreground">{t("LanWeb_Password_Policy")}</p><div className={`mt-4 ${SETTINGS_ROWS}`}>{roles.map((role) => { const info = data?.auth[role]; return <Field key={role} label={t(role === "staff" ? "LanWeb_Password_Staff" : "LanWeb_Password_Admin")} description={info ? t(role === "staff" ? "LanWeb_Password_Staff_Desc" : "LanWeb_Password_Admin_Desc", { kind: t(info.kind === "pin" ? "LanWeb_Password_Kind_Pin" : "LanWeb_Password_Kind_Text", { len: info.length }), date: formatIsoDateTime(info.changedAt, i18n.language) }) : t("LanWeb_Password_Unset")}><div><Button variant="outline" onClick={() => { setPasswordRole(role); setKind(info?.kind === "text" ? "text" : "pin"); }}>{t(info ? "LanWeb_Password_Change" : "LanWeb_Password_Set")}</Button></div></Field>; })}</div><h3 className="mt-5 text-sm font-semibold">{t("LanWeb_Lockouts")}</h3>{data?.lockouts.length ? data.lockouts.map((lockout) => <div key={`${lockout.ip}-${lockout.role}`} className="mt-2 flex items-center justify-between gap-2 text-xs"><span>{t("LanWeb_Lockout_Row", { ip: lockout.ip, role: t(lockout.role === "staff" ? "LanWeb_Password_Staff" : "LanWeb_Password_Admin"), remaining: remaining(lockout.until) })}</span><Button variant="outline" onClick={() => void lanWebClearLockout(lockout.ip, lockout.role).then(load)}>{t("LanWeb_Lockout_Clear")}</Button></div>) : <p className="mt-2 text-xs text-muted-foreground">{t("LanWeb_LockoutsEmpty")}</p>}</section>
    <section className={SETTINGS_CARD}><div className="flex items-center justify-between gap-2"><h2 className="text-sm font-semibold">{t("LanWeb_Sessions_Title")}</h2><Button variant="outline" disabled={!sessions.length} onClick={() => { if (window.confirm(t("LanWeb_EndAllConfirm"))) void lanWebEndSession(null).then(load); }}>{t("LanWeb_Sessions_EndAll")}</Button></div><div className="mt-3 space-y-2">{sessions.map((session) => <div key={session.id} className="flex items-center justify-between gap-2 text-sm"><span>{t(session.role === "staff" ? "LanWeb_Password_Staff" : "LanWeb_Password_Admin")} · {session.label} · {remaining(session.expiresAt)}</span><Button variant="outline" onClick={() => void lanWebEndSession(session.id).then(load)}>{t("LanWeb_Sessions_End")}</Button></div>)}{!sessions.length && <p className="text-xs text-muted-foreground">{t("LanWeb_SessionsEmpty")}</p>}</div><p className="mt-5 text-xs text-muted-foreground">{t("LanWeb_Sessions_Audit")}</p><h3 className="mt-3 text-sm font-semibold">{t("LanWeb_Audit")}</h3><div className="mt-2 max-h-32 overflow-auto text-xs text-muted-foreground">{data?.audit.map((entry, index) => <p key={index}>{formatIsoDateTime(entry.ts, i18n.language)} · {entry.event}</p>)}</div></section>
    <Dialog open={passwordRole !== null} onOpenChange={(open) => { if (!open) closePasswordDialog(); }}><DialogHeader><DialogTitle>{t("LanWeb_Password_Dialog", { role: passwordRole && t(passwordRole === "staff" ? "LanWeb_Password_Staff" : "LanWeb_Password_Admin") })}</DialogTitle></DialogHeader><DialogBody><div className="flex gap-2"><Button variant={kind === "pin" ? "default" : "outline"} onClick={() => setKind("pin")}>{t("LanWeb_Password_Dialog_Pin")}</Button><Button variant={kind === "text" ? "default" : "outline"} onClick={() => setKind("text")}>{t("LanWeb_Password_Dialog_Text")}</Button></div><label className="mt-4 block text-sm">{t("LanWeb_Password_Dialog_New")}<input aria-label={t("LanWeb_Password_Dialog_New")} type="password" inputMode={kind === "pin" ? "numeric" : "text"} value={secret} onChange={(event) => setSecret(event.target.value)} className="mt-1 w-full rounded border bg-background px-2 py-1"/></label><label className="mt-3 block text-sm">{t("LanWeb_Password_Dialog_Repeat")}<input aria-label={t("LanWeb_Password_Dialog_Repeat")} type="password" inputMode={kind === "pin" ? "numeric" : "text"} value={confirm} onChange={(event) => setConfirm(event.target.value)} className="mt-1 w-full rounded border bg-background px-2 py-1"/></label><p className="mt-3 text-xs text-muted-foreground">{passwordValid ? t("LanWeb_Password_Valid") : t(kind === "pin" ? "LanWeb_Password_Dialog_Pin" : "LanWeb_Password_Dialog_Text")}</p>{passwordRole === "admin" && kind === "pin" && secret.length < 6 && <p className="mt-1 text-xs text-muted-foreground">{t("LanWeb_Password_AdminWeakPin")}</p>}<p className="mt-3 text-xs text-destructive">{t("LanWeb_Password_Dialog_Warn")}</p></DialogBody><DialogFooter><Button variant="outline" onClick={closePasswordDialog}>{t("Common_Cancel")}</Button><Button disabled={!passwordValid || secret !== confirm} onClick={() => void setPassword()}>{t("LanWeb_Save")}</Button></DialogFooter></Dialog>
  </div>;
}

/** Mirrors `valid_custom_port` (acc-lan-web `config.rs`); empty means no custom port. */
function customPortValid(text: string) {
  if (text === "") return true;
  const port = Number(text);
  return /^\d+$/.test(text) && port >= 1024 && port <= 65535 && ![8080, 48120, 48123].includes(port);
}

/** mm:ss, or h:mm:ss for a staff session's 12 hours (mm:ss alone would read 671:56). */
function remainingText(ms: number) {
  const hours = Math.floor(ms / 3_600_000);
  return hours ? `${hours}:${timeSpanToShortString(ms - hours * 3_600_000)}` : timeSpanToShortString(ms);
}

function firewallText(firewall: LanWebSnapshot["firewall"] | undefined, t: (key: string, values?: Record<string, unknown>) => string) { if (!firewall) return t("LanWeb_AccessWaiting"); if (firewall.state === "blocked") return t("LanWeb_Firewall_Blocked", { rules: firewall.rules.join(", ") }); if (firewall.state === "stale") return t("LanWeb_Firewall_Stale"); if (firewall.state === "missing") return t("LanWeb_Firewall_Missing"); if (firewall.state === "allowed") return t("LanWeb_Firewall_Allowed"); if (firewall.state === "unknown") return t("LanWeb_Firewall_Unknown"); return t("LanWeb_Firewall_Off"); }
