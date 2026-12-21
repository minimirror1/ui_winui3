import { useEffect, useState } from "react";
import { Monitor, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Field } from "./Field";
import { SETTINGS_CARD, SETTINGS_ROWS } from "./card";
import { lanWebConfigure, lanWebEndSession, lanWebFirewall, lanWebSessions, lanWebSetPassword, lanWebStatus, type LanWebSession, type LanWebSnapshot } from "@/ipc/lanWeb";

/** PC-only bootstrap surface. It intentionally owns neither the wallpaper upload port nor its rule. */
export function LanWebTab() {
  const [data, setData] = useState<LanWebSnapshot | null>(null); const [sessions, setSessions] = useState<LanWebSession[]>([]); const [secret, setSecret] = useState(""); const [message, setMessage] = useState("");
  const load = async () => { try { setData(await lanWebStatus()); setSessions(await lanWebSessions()); } catch { setMessage("로컬 웹 제어 상태를 읽지 못했습니다."); } };
  useEffect(() => { void load(); }, []);
  const save = async (patch: Partial<NonNullable<typeof data>["settings"]>) => { if (!data) return; try { await lanWebConfigure({ ...data.settings, ...patch }); await load(); } catch (e) { setMessage(String(e)); } };
  const port = data?.status.port; const url = data?.status.addresses[0] ? `${data.status.addresses[0]}${port && !data.status.addresses[0].endsWith(`:${port}`) ? `:${port}` : ""}` : "";
  return <div className="grid max-w-6xl grid-cols-1 items-start gap-6 xl:grid-cols-2">
    <section className={SETTINGS_CARD}><h2 className="flex items-center gap-2 text-sm font-semibold"><Monitor size={16}/>로컬 웹 제어</h2><p className="text-xs text-muted-foreground">한 번 켜면 ACC2를 시작할 때 자동으로 시작합니다. 바탕화면 휴대폰 업로드(48123)는 별도 기능이며 변경되지 않습니다.</p>{message && <p role="alert" className="text-sm text-destructive">{message}</p>}<div className={SETTINGS_ROWS}>
      <Field label="로컬 웹 제어 사용" description={`상태: ${data?.status.phase ?? "확인 중"}`}><Switch checked={data?.settings.enabled ?? false} onCheckedChange={(enabled) => void save({ enabled })} aria-label="로컬 웹 제어 사용"/></Field>
      <Field label="PC 번호" description="같은 매장에서 중복되지 않는 01~99 번호입니다."><input aria-label="PC 번호" className="w-20 rounded border bg-background px-2 py-1" value={data?.settings.pcNumber ?? 1} min="1" max="99" type="number" onChange={(e) => void save({ pcNumber: Number(e.target.value) })}/></Field>
      <Field label="포트" description={`80 → 8080 → 48120 자동 대체${data?.status.fallbackFrom ? ` · ${data.status.fallbackFrom}에서 대체됨` : ""}`}><input aria-label="사용자 지정 포트" placeholder="고급 포트" className="w-32 rounded border bg-background px-2 py-1" type="number" value={data?.settings.customPort ?? ""} onChange={(e) => void save({ customPort: e.target.value ? Number(e.target.value) : null })}/></Field>
      <Field label="방화벽" description="LocalSubnet TCP 80, 8080, 48120 및 사용자 지정 포트만 허용합니다."><Button variant="outline" onClick={() => void lanWebFirewall(true).then(load)}>허용</Button></Field>
      <Field label="mDNS 이름" description={data ? `acc-${String(data.settings.pcNumber).padStart(2, "0")}.local · IP 주소 QR을 함께 사용하십시오.` : "확인 중"}><Button variant="outline" icon={<RefreshCw size={14}/>} onClick={() => void load()}>새로 고침</Button></Field>
      <Field label="접속 주소" description={url || "서버를 시작하면 실제 포트와 주소가 표시됩니다."}><Button variant="outline" disabled={!url} onClick={() => navigator.clipboard?.writeText(url)}>주소 복사</Button></Field>
    </div></section>
    <section className={SETTINGS_CARD}><h2 className="text-sm font-semibold">비밀번호와 세션</h2><p className="text-xs text-muted-foreground">직원 12시간, 관리자 30분입니다. 숫자 PIN은 4~8자리, 문자 비밀번호는 8~64자입니다.</p><div className={SETTINGS_ROWS}>
      {(["staff", "admin"] as const).map(role => <Field key={role} label={role === "staff" ? "직원 비밀번호" : "관리자 비밀번호"} description={role === "admin" ? "관리자 PIN은 6자리 이상을 권장합니다." : ""}><div className="flex gap-2"><input aria-label={`${role} 비밀번호`} type="password" value={secret} onChange={e => setSecret(e.target.value)} className="w-40 rounded border bg-background px-2 py-1"/><Button variant="outline" disabled={!secret} onClick={() => void lanWebSetPassword(role, secret).then(() => { setSecret(""); load(); })}>설정</Button></div></Field>)}
      <Field label="활성 세션" description={`${sessions.length}개`}><Button variant="outline" onClick={() => void lanWebEndSession(null).then(load)}>모두 종료</Button></Field>
      {sessions.map(s => <div key={s.id} className="flex items-center justify-between text-sm"><span>{s.role === "staff" ? "직원" : "관리자"} · {s.label}</span><Button variant="outline" onClick={() => void lanWebEndSession(s.id).then(load)}>종료</Button></div>)}
    </div></section>
  </div>;
}
