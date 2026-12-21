/* Embedded, dependency-free staff client. All server values are escaped before HTML insertion. */
(() => {
  "use strict";
  const root = document.getElementById("root"), dialog = document.getElementById("dialog");
  let lang = localStorage.getItem("acc.lang") || (navigator.language.startsWith("zh") ? "zh" : navigator.language.startsWith("ko") ? "ko" : "en");
  if (!window.ACC_STRINGS[lang]) lang = "en";
  let theme = localStorage.getItem("acc.theme") || "auto";
  let info, session, state = { connection: {}, devices: [] }, page = "landing", role = "staff", pin = true, peers = [], adminTab = "dashboard", scheduleData = null;
  let socket, reconnect, retry = 0, live = false, seq = 0, start = "", heard = 0, unlocked = 0;
  let lockUntil = 0, lockMinutes = 5, loginBusy = false, busy = false, offset = 0, serial = 0;
  const pending = new Set();
  const now = () => Date.now() + offset;
  const t = (key, vars = {}) => (window.ACC_STRINGS[lang]["web." + key] || window.ACC_STRINGS.en["web." + key] || key).replace(/{{(\w+)}}/g, (_, k) => vars[k] ?? "");
  const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const b = (action, label, cls = "outline", extra = "") => `<button class="btn ${cls}" data-action="${action}" ${extra}>${esc(label)}</button>`;
  const duration = ms => { const s = Math.max(0, Math.ceil(ms / 1000)); return s >= 3600 ? t("dur.hm", { h: Math.floor(s / 3600), m: Math.floor(s % 3600 / 60) }) : t("dur.ms", { m: Math.floor(s / 60), s: s % 60 }); };
  function toast(text) { const el = document.createElement("div"); el.className = "toast"; el.textContent = text; document.getElementById("toasts").append(el); setTimeout(() => el.remove(), 5500); }
  function applyTheme() { document.documentElement.classList.toggle("dark", theme === "dark" || (theme === "auto" && matchMedia("(prefers-color-scheme: dark)").matches)); document.documentElement.lang = lang === "zh" ? "zh-CN" : lang; }
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", applyTheme);
  async function api(path, method = "GET", body) {
    const response = await fetch("/api" + path, { method, credentials: "same-origin", headers: { "X-ACC-Request": "1", ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const data = response.status === 204 ? null : await response.json();
    if (!response.ok) { if (response.status === 401 && session && path !== "/auth/login") end(t("session.expired")); throw data; }
    return data;
  }
  function preferences() {
    return `<label class="lbl">${t("lang")}</label><div class="segs">${[["ko", "한국어"], ["en", "English"], ["zh", "中文"]].map(([v, name]) => b("lang:" + v, name, "", `aria-pressed="${lang === v}"`)).join("")}</div><label class="lbl">${t("theme")}</label><div class="segs">${["auto", "light", "dark"].map(v => b("theme:" + v, t("theme." + v), "", `aria-pressed="${theme === v}"`)).join("")}</div>`;
  }
  function render() {
    applyTheme();
    const pc = b("pc", info?.host || "ACC2", "pill");
    let top = `<div class="row gap2"><div class="brand"><img src="assets/icon.svg" alt=""><span>${t("brand.name")}<br>${t("brand.sub")}</span></div><span class="sp"></span>${pc}</div>`, body = "", footer = "";
    if (page === "landing") {
      body = `<div class="hero"><h1>${t("landing.title", { n: info?.pc || "01" })}</h1><p>${esc(info?.address)} · ${t("landing.devices", { count: info?.deviceCount || 0 })}</p><p>${t("landing.hint")}</p></div>${["staff", "admin"].map(r => `<button class="role ${r}" data-action="role:${r}" ${!info?.roles[r].set ? "disabled" : ""}><span class="circ">${r === "staff" ? "♙" : "◇"}</span><span class="tx"><span class="nm">${t("role." + r)}</span><span class="hint">${t("role." + r + ".hint")}</span><span class="keep">${info?.roles[r].set ? t("role.keep", { duration: t(r === "staff" ? "dur.12h" : "dur.30m") }) : t("role.unset")}</span></span><span>›</span></button>`).join("")}${preferences()}<p class="note info">${t("landing.lan")}</p>`;
    } else if (page === "login") {
      top = `<div class="row">${b("back", "‹ " + t("login.back"), "back")}<span class="sp"></span>${pc}</div><h1 class="login-title">${t("login.title", { role: t("role." + role) })}</h1>`;
      body = `<div class="segs">${b("mode:pin", t("login.pin"), "", `aria-pressed="${pin}"`)}${b("mode:text", t("login.text"), "", `aria-pressed="${!pin}"`)}</div><form id="login"><label class="field"><span class="sr-only">${t("login.password")}</span><input id="secret" name="password" type="password" autocomplete="current-password" maxlength="${pin ? 8 : 64}" ${pin ? 'inputmode="numeric" pattern="[0-9]{4,8}"' : ""} required><button class="eye txt" type="button" data-action="show">${t("login.showText")}</button></label><p id="login-error" class="note danger" role="alert" hidden></p><div class="grow"></div><p class="fine">${t("login.fine")}</p>${pin ? `<div class="keypad">${[1,2,3,4,5,6,7,8,9].map(n => b("digit:" + n, n, "", 'type="button"')).join("")}${b("delete", t("login.delete"), "fn", 'type="button"')}${b("digit:0", "0", "", 'type="button"')}<button class="go" id="submit" type="submit">${t("login.submit")}</button></div>` : `<button class="btn pri wide" id="submit" type="submit">${t("login.submit")}</button>`}</form>`;
      footer = `<span>${t("login.footer")}</span>`;
    } else {
      top = `<div class="row gap2">${pc}<span class="sp"></span><span class="pill badge" id="session-chip"></span></div><div class="stopwrap">${b("stop", t("stopAll"), "stopall", `id="stop" ${!live || !state.connection.connected || busy ? "disabled" : ""}`)}</div><p class="fine" id="sync">${t(live ? "sync.live" : "sync.offline")}</p>`;
      body = session?.role === "admin" ? adminBody() : `<div class="strip">${["playing", "paused", "stopped", "offline", "fault"].map(k => `<span class="chip ${k === "playing" || k === "paused" ? "play" : k === "offline" ? "off" : k === "fault" ? "fault" : ""}">${t("summary." + k, { n: state.devices.filter(d => status(d) === k).length })}</span>`).join("")}</div>${unlockCard()}<div id="devices">${state.devices.map(card).join("") || `<p class="empty">${t("empty.devices")}</p>`}</div>${preferences()}`;
      footer = `${b("switch", t("session.switchRole"))}${b("logout", t("session.logout"))}`;
    }
    root.innerHTML = `<div class="m"><header class="top ${page === "landing" ? "plain" : ""}">${top}</header><main class="body loose">${body}</main><footer class="bottom row gap2">${footer}</footer></div>`;
    document.getElementById("login")?.addEventListener("submit", login);
    state.devices.forEach(d => { const el = document.getElementById("progress-" + d.id); if (el) el.style.width = Math.max(0, Math.min(100, d.motionProgress * 100)) + "%"; });
    tick();
  }
  function unlockCard() { return `<section class="card unlock"><div class="row gap2"><div class="txt"><div class="tt" id="lock-title"></div><div class="ds" id="lock-desc"></div></div><button data-action="unlock" class="swbtn" role="switch" id="unlock" aria-label="${t("unlock.label")}"><span class="sw"></span></button></div></section>`; }
  function adminBody() {
    const nav = [["dashboard","대시보드"],["schedule","스케줄"],["files","파일"],["wallpaper","바탕화면"],["settings","설정"]].map(([id,label]) => b("tab:"+id,label, adminTab===id ? "pri" : "outline", `aria-pressed="${adminTab===id}"`)).join("");
    let content = "";
    if (adminTab === "dashboard") content = `<div class="admin-tiles"><button data-action="tab:dashboard" class="card tile"><b>장치 현황</b><span>${state.devices.filter(d=>d.isConnected).length}대 연결</span></button><button data-action="tab:schedule" class="card tile"><b>운영시간 · 오늘</b><span>10:00–22:00 · 날짜별 예외 ${(scheduleData?.overrides||[]).length}건</span></button><button data-action="tab:wallpaper" class="card tile"><b>바탕화면</b><span>준비 중</span></button><button data-action="tab:settings" class="card tile"><b>접속 세션</b><span>세션 관리 ›</span></button></div>${unlockCard()}<h2>장치 빠른 제어</h2>${state.devices.map(card).join("")}`;
    if (adminTab === "schedule") content = `<section class="card admin-card"><h2>운영시간</h2>${(scheduleData?.weekly||[]).map(d=>`<div class="admin-row"><b>${esc(d.day)}</b><span>${d.closed ? "휴무" : esc(d.open+"–"+d.close)}</span></div>`).join("") || "불러오는 중…"}<div class="row gap2">${b("schedule-save","저장","pri")}${b("schedule-compare","서버와 비교")}${b("schedule-sync","서버로 보내기")}</div></section><section class="card admin-card"><h2>날짜별 예외</h2><p>${(scheduleData?.overrides||[]).length}건</p>${b("override-add","예외 추가")}</section>`;
    if (adminTab === "files" || adminTab === "wallpaper") content = `<section class="card admin-card"><h2>${adminTab === "files" ? "파일" : "바탕화면"}</h2><p>이 기능은 다음 단계에서 준비됩니다.</p></section>`;
    if (adminTab === "settings") content = `<section class="card admin-card"><h2>접속 세션</h2><div id="admin-sessions">불러오는 중…</div></section><section class="card admin-card"><h2>매장/서버</h2>${b("store-test","연결 테스트")}${b("reconnect","재연결")}</section><section class="card admin-card"><h2>PC에서만 할 수 있는 작업</h2><p>API 키 입력, COM 연결, 업데이트 설치, Windows 시작 설정, PC 파일 선택, 로컬 웹 제어 비밀번호 및 방화벽 설정</p></section>${preferences()}`;
    return `${content}<nav class="admin-nav">${nav}</nav>`;
  }
  function status(d) { return !d.isConnected ? "offline" : d.hasError ? "fault" : d.motionState.toLowerCase(); }
  function name(d) { return [d.savedName, d.name].find(n => n?.trim() && !new RegExp(`^(Device|장치|设备)\\s+0*${d.id}$`, "i").test(n)) || t("device.defaultName", { id: d.id }); }
  function card(d) {
    const st = status(d), action = d.motionState === "Playing" ? "pause" : "play";
    return `<section class="card dev ${st === "playing" ? "active" : st}"><i class="stripe"></i><div class="head"><div class="tx"><div class="nm">${esc(name(d))}</div><div class="st">${t("device.status." + st)}</div></div><span class="id">${d.id}</span></div><div class="times"><span>${duration(d.motionCurrentTimeMs)}</span><span>${duration(d.motionTotalTimeMs)}</span></div><div class="prog"><i id="progress-${d.id}"></i></div><div class="row gap2">${b("motion:" + d.id + ":" + action, t("device." + action), "md main", `data-device="${d.id}"`)}${b("motion:" + d.id + ":stop", t("device.stop"), "md outline", `data-device="${d.id}"`)}<span class="pw">${esc(t("device.power", { state: d.powerStatus }))}</span></div>${b("files:" + d.id, t("motions.title"), "sm")}</section>`;
  }
  function modal(title, body, confirm) {
    dialog.innerHTML = `<h2>${esc(title)}</h2><p>${esc(body)}</p><div class="row gap2">${b("close", t("pc.close"))}${confirm ? b("confirm-stop", t("stopAll.confirmAll"), "danger") : ""}</div>`;
    dialog.showModal();
  }
  async function showPeers() {
    if (!session) { modal(t("pc.title"), t("pc.loginNeeded")); return; }
    try { peers = (await api("/peers")).peers || []; } catch { peers = []; }
    const current = `<p class="note info">${esc(info.mdnsHost || info.host)} · ${t("pc.current")}</p>`;
    const rows = peers.map(peer => `<button class="btn wide ${peer.online ? "outline" : ""}" data-action="peer:${esc(peer.ip)}:${peer.port}" ${peer.online ? "" : "disabled"}>${esc(peer.host)} · ${peer.online ? t("pc.loginNeeded", { port: peer.port }) : t("pc.offline")}</button>`).join("");
    dialog.innerHTML = `<h2>${esc(t("pc.title"))}</h2><p>${esc(t("pc.desc"))}</p>${current}${rows || `<p>${esc(t("pc.none"))}</p>`}<label class="sr-only" for="peer-ip">${esc(t("pc.openIp"))}</label><input id="peer-ip" class="input" inputmode="url" placeholder="http://192.168.0."/><div class="row gap2">${b("peer-ip-submit", t("pc.openIp"))}${b("peer-refresh", t("pc.rescan"))}${b("close", t("pc.close"))}</div>`;
    dialog.showModal();
  }
  async function login(event) {
    event.preventDefault(); if (loginBusy || Date.now() < lockUntil) return;
    loginBusy = true; tick();
    const input = document.getElementById("secret");
    try {
      session = await api("/auth/login", "POST", { role, secret: input.value });
      offset = Date.parse(session.serverTime) - Date.now(); input.value = "";
      await dashboard();
    } catch (e) {
      if (e.retryAfterSec) { lockUntil = Date.now() + e.retryAfterSec * 1000; lockMinutes = e.lockMinutes || 1; }
      const error = document.getElementById("login-error");
      if (error) { error.hidden = false; error.textContent = e.error === "invalid" ? t("login.invalid", { left: e.attemptsLeft }) : t(e.error === "notSet" ? "login.unset" : e.error === "locked" ? "login.tooMany" : "error.generic"); }
      input.value = "";
    } finally { loginBusy = false; tick(); }
  }
  async function dashboard() {
    const data = await api("/state"); state = data.state; seq = data.seq; start = data.serverStartId; page = "dashboard"; unlocked = 0; history.replaceState(null, "", "/s"); render(); connect();
  }
  function end(message) {
    session = null; live = false; unlocked = 0; clearTimeout(reconnect); if (socket) { socket.onclose = null; socket.close(); socket = null; }
    page = "landing"; dialog.close(); history.replaceState(null, "", "/"); render(); if (message) toast(message);
  }
  function connect() {
    if (!session) return;
    socket = new WebSocket(`ws://${location.host}/ws?since=${seq}&start=${encodeURIComponent(start)}`);
    heard = Date.now();
    socket.onmessage = event => {
      heard = Date.now(); const m = JSON.parse(event.data); retry = 0;
      if (m.t === "ping") { socket.send('{"t":"pong"}'); return; }
      const wasLive = live; live = true;
      if (m.t === "hello") { offset = Date.parse(m.serverTime) - Date.now(); start = m.serverStartId; }
      if (m.seq !== undefined) seq = m.seq;
      if (m.t === "snapshot") state = m.state;
      if (m.t === "delta") m.changes.forEach(c => { if (c.path === "devices" || c.path === "connection") state[c.path] = c.value; else { const i = state.devices.findIndex(d => d.id === c.value.id); if (i >= 0) state.devices[i] = c.value; } });
      if (m.t === "event") {
        const actor = m.actor.kind === "pc" ? t("actor.pc") : t("actor." + m.actor.role, { label: m.actor.label, ga: "이" });
        if (m.kind === "superseded" && m.payload.loserSessionId === session.sessionId) toast(t("toast.super." + m.payload.action, { actor, id: m.payload.deviceId, state: t("device.status." + status(state.devices.find(d => d.id === m.payload.deviceId) || { motionState: "Idle" })) }));
        else if (m.actor.sessionId !== session.sessionId && (m.kind === "stopAll" || (m.kind === "command" && m.payload.ok))) toast(t(m.kind === "stopAll" ? "toast.stopAll" : "toast.cmd." + m.payload.action, { actor, id: m.payload.deviceId }));
      }
      if (page === "dashboard" && (m.t === "snapshot" || m.t === "delta" || !wasLive)) render();
    };
    socket.onclose = event => {
      live = false; unlocked = 0;
      if ([4401,4403,4404,1000].includes(event.code)) { end(t(event.code === 4403 ? "session.passwordChanged" : event.code === 4404 ? "session.endedByPc" : "session.expired")); return; }
      if (page === "dashboard") render();
      if (event.code === 4429) toast(t("offline.tooMany"));
      reconnect = setTimeout(connect, [1000,2000,4000,8000,15000][Math.min(retry++,4)]);
    };
  }
  function tick() {
    if (page === "login") {
      const submit = document.getElementById("submit"); if (submit) submit.disabled = loginBusy || Date.now() < lockUntil;
      if (Date.now() < lockUntil) { const el = document.getElementById("login-error"); el.hidden = false; el.textContent = t("login.locked", { minutes: lockMinutes, remaining: duration(lockUntil - Date.now()) }); }
    }
    if (page !== "dashboard" || !session) return;
    if (now() >= Date.parse(session.expiresAt)) { end(t("session.expired")); return; }
    const on = Date.now() < unlocked && live;
    document.getElementById("session-chip").textContent = t("session.chip", { role: t("role." + session.role + ".short"), remaining: duration(Date.parse(session.expiresAt) - now()) });
    const lockTitle = document.getElementById("lock-title"), lockDesc = document.getElementById("lock-desc"), unlockButton = document.getElementById("unlock");
    if (lockTitle) lockTitle.textContent = t(on ? "unlock.on" : "unlock.off");
    if (lockDesc) lockDesc.textContent = t(on ? "unlock.onDesc" : "unlock.offDesc", { seconds: Math.ceil((unlocked - Date.now()) / 1000) });
    if (unlockButton) unlockButton.setAttribute("aria-checked", String(on));
    root.querySelectorAll("[data-device]").forEach(el => { const d = state.devices.find(d => d.id === Number(el.dataset.device)); el.disabled = !on || !state.connection.connected || !d?.isConnected || pending.has(d.id); el.setAttribute("aria-disabled", String(el.disabled)); });
    if (live && Date.now() - heard > 30000) { live = false; unlocked = 0; socket.close(); render(); }
  }
  async function command(path, body) {
    return api(path, "POST", { cmdId: `${Date.now()}-${++serial}-${Math.random().toString(36).slice(2)}`, ...body });
  }
  async function click(event) {
    const el = event.target.closest("[data-action]"); if (!el || el.disabled) return;
    const [action, value, motion] = el.dataset.action.split(":");
    try {
      if (action === "lang") { lang = value; localStorage.setItem("acc.lang", lang); render(); }
      if (action === "theme") { theme = value; localStorage.setItem("acc.theme", theme); render(); }
      if (action === "role") { role = value; page = "login"; pin = info.roles[role].kind === "pin"; lockUntil = 0; history.replaceState(null, "", "/login?role=" + role); render(); }
      if (action === "back") { page = "landing"; render(); }
      if (action === "mode") { pin = value === "pin"; render(); }
      if (action === "show") { const input = document.getElementById("secret"); input.type = input.type === "password" ? "text" : "password"; }
      if (action === "digit") { const input = document.getElementById("secret"); if (input.value.length < 8) input.value += value; }
      if (action === "delete") { const input = document.getElementById("secret"); input.value = input.value.slice(0, -1); }
      if (action === "pc") await showPeers();
      if (action === "peer-refresh") await showPeers();
      if (action === "peer" && value) location.href = `http://${value}:${motion}/?from=${encodeURIComponent(info.host)}&role=${encodeURIComponent(session.role)}`;
      if (action === "peer-ip-submit") { const ip = document.getElementById("peer-ip")?.value.trim(); if (ip) location.href = `${/^https?:\/\//.test(ip) ? ip : `http://${ip}`}/?from=${encodeURIComponent(info.host)}&role=${encodeURIComponent(session.role)}`; }
      if (action === "close") dialog.close();
      if (action === "unlock") { unlocked = Date.now() < unlocked ? 0 : Date.now() + 60000; tick(); }
      if (action === "tab") { adminTab = value; if (value === "schedule") scheduleData = await api("/schedule"); render(); if (value === "settings") { const data = await api("/sessions"); const box = document.getElementById("admin-sessions"); if (box) box.innerHTML = data.sessions.map(s => `<div class="admin-row"><span>${esc(s.role)} ${esc(s.label)}</span>${s.current ? "현재" : b("end-session:"+s.id,"종료")}</div>`).join(""); } }
      if (action === "schedule-save") { if (scheduleData) { await api("/schedule", "PUT", scheduleData); toast("운영시간을 저장했습니다."); } }
      if (action === "schedule-compare") { const r=await api("/schedule/compare","POST",{}); toast(r.status === "same" ? "서버와 같습니다." : "차이가 있습니다."); }
      if (action === "schedule-sync") { await api("/schedule/sync","POST",{}); toast("서버로 보냈습니다."); }
      if (action === "override-add") { scheduleData ||= {weekly:[],overrides:[]}; scheduleData.overrides.push({date:new Date().toISOString().slice(0,10),closed:true,reason:"휴무"}); await api("/schedule/overrides","PUT",{overrides:scheduleData.overrides}); render(); }
      if (action === "end-session") { await api("/sessions/"+value,"DELETE"); render(); }
      if (action === "store-test") { const r=await api("/store/test","POST",{}); toast(r.ok ? "연결되었습니다." : "연결되지 않았습니다."); }
      if (action === "reconnect") { await api("/connection/reconnect","POST",{}); toast("재연결을 요청했습니다."); }
      if (action === "stop") modal(t("stopAll.confirmTitle"), t("stopAll.confirmBody", { count: state.devices.length }), true);
      if (action === "confirm-stop" && live && !busy) {
        dialog.close(); busy = true; render();
        try { const result = await command("/stop-all"); toast(t(result.outcome.failed.length ? "stopAll.resultFail" : "stopAll.result", { succeeded: result.outcome.succeeded.length, failed: result.outcome.failed.length, ids: result.outcome.failed.join(", ") })); } finally { busy = false; render(); }
      }
      if (action === "motion" && live && Date.now() < unlocked) {
        const id = Number(value); pending.add(id); unlocked = Date.now() + 60000; tick();
        try { const result = await command(`/devices/${id}/motion`, { action: motion }); if (result.outcome.device) { const i = state.devices.findIndex(d => d.id === id); state.devices[i] = result.outcome.device; } } finally { pending.delete(id); render(); }
      }
      if (action === "files") { const result = await api(`/devices/${value}/motions`); modal(t("motions.title"), t("motions.readOnly") + "\n\n" + (result.files.map(f => `${f.name} (${f.size})`).join("\n") || t("motions.empty"))); }
      if (action === "logout" || action === "switch") { await api("/auth/session", "DELETE"); end(); }
    } catch (e) { toast(t(e.error === "forbidden" ? "error.forbidden" : "error.generic")); }
  }
  root.addEventListener("click", click); dialog.addEventListener("click", click);
  setInterval(tick, 1000);
  async function boot() {
    try { info = await api("/info"); try { session = await api("/auth/session"); } catch { session = null; } if (session) await dashboard(); else { render(); const r = new URLSearchParams(location.search).get("role"); if (["staff", "admin"].includes(r) && info.roles[r].set) { role = r; pin = info.roles[r].kind === "pin"; page = "login"; render(); } const from = new URLSearchParams(location.search).get("from"); if (from) toast(t("pc.arrived", { host: from })); } }
    catch { root.innerHTML = `<main class="notice-screen"><p>${t("error.network")}</p>${b("reload", t("common.retry"))}</main>`; root.querySelector("button").onclick = boot; }
  }
  boot();
})();
