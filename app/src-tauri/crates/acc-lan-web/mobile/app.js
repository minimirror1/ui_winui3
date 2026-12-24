/* Embedded, dependency-free phone client (staff + admin). All server values are escaped before HTML insertion;
   every visible word comes from strings.js through t(). */
(() => {
  "use strict";
  const root = document.getElementById("root"), dialog = document.getElementById("dialog");
  let lang = localStorage.getItem("acc.lang") || (navigator.language.startsWith("zh") ? "zh" : navigator.language.startsWith("ko") ? "ko" : "en");
  if (!window.ACC_STRINGS[lang]) lang = "en";
  let theme = localStorage.getItem("acc.theme") || "auto";
  let info, session, state = { connection: {}, devices: [] }, page = "landing", role = "staff", pin = true, peers = [];
  let socket, reconnect, retry = 0, live = false, seq = 0, start = "", heard = 0, unlocked = 0;
  let lockUntil = 0, lockMinutes = 5, loginBusy = false, busy = false, offset = 0, serial = 0;
  const pending = new Set();
  // Admin state.
  let adminTab = "dashboard", view = null, warned = false;
  let hours = null, draft = null, dirty = false, range = null, compareResults = null, ovr = null, sessions = null, store = null, audit = null;
  let testReport = null, testing = false, inspecting = false, scanning = false;
  const inspected = {}, relayUntil = {}, progress = {};
  let hold = null, confirmResolve = null, conflictAsk = null;
  // Admin 파일 / 바탕화면.
  let fdev = null, fview = "tree", ftree = null, fbusy = false, editor = null, mlist = null, mfile = null, mname = "", transfer = null, other = null;
  const fopen = new Set();
  let wp = null, wpPhotos = [], wpBusy = null;

  const now = () => Date.now() + offset;
  const t = (key, vars = {}) => (window.ACC_STRINGS[lang]["web." + key] || window.ACC_STRINGS.en["web." + key] || key).replace(/{{(\w+)}}/g, (_, k) => vars[k] ?? "");
  const ta = (key, vars) => t("admin." + key, vars);
  const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  // Inline 24 px icons (no xmlns, no external files); `class="f"` marks a filled shape.
  const ICONS = {
    "chevron-right": '<path d="M9 6l6 6-6 6"/>', "chevron-left": '<path d="M15 6l-6 6 6 6"/>', "chevron-down": '<path d="M6 9l6 6 6-6"/>',
    dashboard: '<rect x="3.5" y="3.5" width="7" height="8" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="5" rx="1.5"/><rect x="13.5" y="12.5" width="7" height="8" rx="1.5"/><rect x="3.5" y="15.5" width="7" height="5" rx="1.5"/>',
    calendar: '<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
    folder: '<path d="M3.5 7a2 2 0 0 1 2-2h3.6a2 2 0 0 1 1.5.7L12 7.3h6.5a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/>',
    image: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><circle cx="9" cy="10" r="1.75"/><path d="M4 17l4.5-4 3.5 3 3.5-3.5 5 4.5"/>',
    settings: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
    cpu: '<rect x="6" y="6" width="12" height="12" rx="2.5"/><path d="M9.5 3v3M14.5 3v3M9.5 18v3M14.5 18v3M3 9.5h3M3 14.5h3M18 9.5h3M18 14.5h3"/>',
    clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
    users: '<circle cx="9" cy="8.5" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 5.3a3.5 3.5 0 0 1 0 6.4M18.5 14.6A6.5 6.5 0 0 1 21.5 20"/>',
    shield: '<path d="M12 3l7.5 2.8v5.4c0 4.6-3.1 8-7.5 9.8-4.4-1.8-7.5-5.2-7.5-9.8V5.8z"/><path d="M8.8 12l2.3 2.3 4.2-4.4"/>',
    lock: '<rect x="5" y="11" width="14" height="9.5" rx="2.5"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
    unlock: '<rect x="5" y="11" width="14" height="9.5" rx="2.5"/><path d="M8 11V8a4 4 0 0 1 7.7-1.5"/>',
    "stop-all": '<path d="M8.2 3h7.6L21 8.2v7.6L15.8 21H8.2L3 15.8V8.2z"/><rect class="f" x="9" y="9" width="6" height="6" rx="1"/>',
    play: '<path class="f" d="M8 5.6v12.8a.8.8 0 0 0 1.2.7l10-6.4a.8.8 0 0 0 0-1.4l-10-6.4A.8.8 0 0 0 8 5.6z"/>',
    pause: '<rect class="f" x="6.5" y="5" width="4" height="14" rx="1"/><rect class="f" x="13.5" y="5" width="4" height="14" rx="1"/>',
    stop: '<rect class="f" x="6" y="6" width="12" height="12" rx="2"/>',
    repeat: '<path d="M17 3l3 3-3 3M4 11V9a3 3 0 0 1 3-3h13M7 21l-3-3 3-3M20 13v2a3 3 0 0 1-3 3H4"/>',
    power: '<path d="M12 3.5v8M6.8 7a7.5 7.5 0 1 0 10.4 0"/>',
    activity: '<path d="M3 12h4l3-8 4 16 3-8h4"/>',
    list: '<path d="M9 6.5h11M9 12h11M9 17.5h11M4.5 6.5h.01M4.5 12h.01M4.5 17.5h.01"/>',
    file: '<path d="M13.5 3.5H7a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9zM13.5 3.5V9H19"/>',
    alert: '<path d="M12 4.2l8.4 14.6a1 1 0 0 1-.9 1.5h-15a1 1 0 0 1-.9-1.5zM12 10v4M12 17h.01"/>',
    info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11.5V16M12 8h.01"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    "wifi-off": '<path d="M3 3l18 18M8.5 16.3a5 5 0 0 1 7 0M5 12.8a10 10 0 0 1 5-2.7M19 12.8a10 10 0 0 0-2.2-1.6M2 9a15 15 0 0 1 4.6-2.9M22 9a15 15 0 0 0-11.2-3.9M12 20h.01"/>',
    globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.5 2.4 3.7 5.2 3.7 8.5s-1.2 6.1-3.7 8.5c-2.5-2.4-3.7-5.2-3.7-8.5s1.2-6.1 3.7-8.5z"/>',
    contrast: '<circle cx="12" cy="12" r="8.5"/><path class="f" d="M12 3.5a8.5 8.5 0 0 1 0 17z"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>',
    moon: '<path d="M20 14.5A8.5 8.5 0 1 1 9.5 4 7 7 0 0 0 20 14.5z"/>',
    loader: '<path d="M12 3.5a8.5 8.5 0 1 0 8.5 8.5"/>',
    "arrow-up": '<path d="M12 19V5M6 11l6-6 6 6"/>', "arrow-down": '<path d="M12 5v14M6 13l6 6 6-6"/>',
    x: '<path d="M6 6l12 12M18 6L6 18"/>', plus: '<path d="M12 5v14M5 12h14"/>',
  };
  const ic = (name, cls = "") => `<svg class="ic ${name === "loader" ? "spin" : cls}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${ICONS[name]}</svg>`;
  /** A button; with `icon` / `trail` the label is wrapped, and an empty label leaves the icon alone (give it an aria-label). */
  const b = (action, label, cls = "outline", extra = "", icon = "", trail = "") => `<button class="btn ${cls}" data-action="${action}" ${extra}>${icon || trail ? (icon ? ic(icon) : "") + (label === "" ? "" : `<span>${esc(label)}</span>`) + (trail ? ic(trail, "chev") : "") : esc(label)}</button>`;
  // Time ranges never break after the dash.
  const nb = html => html.replace(/\d\d:\d\d–\d\d:\d\d/g, m => `<span class="nw">${m}</span>`);
  // "A · B · C" → units that wrap whole; the visible text is unchanged.
  const units = text => text.split(" · ").map((u, i, all) => `<span class="u">${nb(esc(u))}${i < all.length - 1 ? " ·" : ""}</span>`).join(" ");
  const duration = ms => { const s = Math.max(0, Math.ceil(ms / 1000)); return s >= 3600 ? t("dur.hm", { h: Math.floor(s / 3600), m: Math.floor(s % 3600 / 60) }) : t("dur.ms", { m: Math.floor(s / 60), s: s % 60 }); };
  // Status-poll PING figures: the run of misses once it reached the disconnect threshold, and the success rate,
  // rounded down so a lost PING never reads as 100.
  const pingMissed = d => d.consecutivePingMisses >= d.pingMissThreshold ? t("device.missed", { n: d.consecutivePingMisses }) : "";
  const pingRate = d => d.pingTotal > 0 ? t("device.pingRate", { rate: d.pingOk >= d.pingTotal ? "100" : (Math.floor(d.pingOk * 1000 / d.pingTotal) / 10).toFixed(1) }) : "";
  const pingBadges = d => {
    const missed = pingMissed(d), rate = pingRate(d);
    return (missed ? `<span class="pw miss">${ic("alert")}${esc(missed)}</span>` : "") + (rate ? `<span class="pw">${esc(rate)}</span>` : "");
  };
  const pingPills = d => { const badges = pingBadges(d); return badges ? `<span class="facts">${badges}</span>` : ""; };
  const powerBadge = d => `<span class="pw ${d.powerStatus === "ON" ? "on" : ""}">${ic("power")}${esc(t("device.power", { state: d.powerStatus }))}</span>`;
  const isDefaultName = d => name(d) === t("device.defaultName", { id: d.id });
  const idChip = d => isDefaultName(d) ? "" : `<span class="id">${esc(t("device.id", { id: d.id }))}</span>`;
  const ST_ICON = { playing: "play", paused: "pause", stopped: "stop", idle: "clock", offline: "wifi-off", fault: "alert" };
  const statusTag = (st, cls = "") => `<span class="stp ${cls} ${st}">${ic(ST_ICON[st] || "clock")}<b>${t("device.status." + st)}</b></span>`;
  const hm = minutes => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
  const mins = text => { const m = /^(\d{1,2}):(\d{2})$/.exec(text || ""); return m ? Number(m[1]) * 60 + Number(m[2]) : NaN; };
  const DAYS = ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"];
  const isAdmin = () => session?.role === "admin";
  function toast(text, kind = "") { const el = document.createElement("div"); el.className = "toast " + kind; el.innerHTML = ic(kind === "ok" ? "check" : kind === "error" || kind === "warn" ? "alert" : "info") + `<span class="tx">${esc(text)}</span>`; document.getElementById("toasts").append(el); setTimeout(() => el.remove(), 5500); }
  function applyTheme() { document.documentElement.classList.toggle("dark", theme === "dark" || (theme === "auto" && matchMedia("(prefers-color-scheme: dark)").matches)); document.documentElement.lang = lang === "zh" ? "zh-CN" : lang; }
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", applyTheme);
  async function api(path, method = "GET", body) {
    const response = await fetch("/api" + path, { method, credentials: "same-origin", headers: { "X-ACC-Request": "1", ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const data = response.status === 204 ? null : await response.json();
    if (!response.ok) { if (response.status === 401 && session && path !== "/auth/login") end(t("session.expired")); throw { status: response.status, ...data }; }
    return data;
  }
  /** The device's own error text; an unsupported CMD or a wrong-length version answer in the page's language. */
  function deviceErrorText(detail) {
    const cmd = /^Unsupported CMD (0x[0-9A-F]{2})/.exec(detail || "");
    if (cmd) return ta("error.unsupportedCmd", { cmd: cmd[1] });
    const size = /^Invalid version payload: expected (\d+) bytes, got (\d+)\.$/.exec(detail || "");
    if (size) return ta("error.versionSize", { expected: size[1], actual: size[2] });
    return detail || "";
  }
  /** The device-kind byte of a version answer (docs/device-version.md). */
  const deviceKind = kind => kind === 1 ? ta("inspect.kindStm32") : kind === 2 ? ta("inspect.kindVirtual") : ta("inspect.kindUnknown", { code: "0x" + kind.toString(16).toUpperCase().padStart(2, "0") });
  /** One sentence for a failed request, from the server's stable error code. */
  function errText(e) {
    switch (e?.error) {
      case "forbidden": return t("error.forbidden");
      case "notConnected": return ta("error.notConnected");
      case "badRequest": return ta("error.badRequest");
      case "busy": return ta("error.busy");
      case "noDevices": return ta("error.noDevices");
      case "holdRequired": return ta("power.hold");
      case "relayLocked": return ta("power.locked");
      case "deviceError": return ta("error.deviceDetail", { detail: deviceErrorText(e.detail) });
      case "badPath": case "badName": return ta("files.err.badName");
      case "tooLarge": return ta("files.err.tooLarge");
      case "empty": return ta("files.err.empty");
      default: return t("error.generic");
    }
  }
  function preferences() {
    const group = (id, icon, label, buttons) => `<div class="lbl" id="${id}">${ic(icon)}${label}</div><div class="segs" role="group" aria-labelledby="${id}">${buttons}</div>`;
    const themeIcon = { auto: "contrast", light: "sun", dark: "moon" };
    return `<div class="prefs">${group("pref-lang", "globe", t("lang"), [["ko", "한국어"], ["en", "English"], ["zh", "中文"]].map(([v, name]) => b("lang:" + v, name, "", `aria-pressed="${lang === v}"`)).join(""))}${group("pref-theme", "contrast", t("theme"), ["auto", "light", "dark"].map(v => b("theme:" + v, t("theme." + v), "", `aria-pressed="${theme === v}"`, themeIcon[v])).join(""))}</div>`;
  }
  function render() {
    applyTheme();
    const pc = b("pc", info?.host || "ACC2", "pill", "", "", "chevron-down");
    let top = `<div class="row gap2"><div class="brand"><img src="assets/icon.svg" alt=""><span>${t("brand.name")}<br>${t("brand.sub")}</span></div><span class="sp"></span>${pc}</div>`, body = "", footer = "";
    if (page === "landing") {
      body = `<div class="hero"><h1>${t("landing.title", { n: info?.pc || "01" })}</h1><p>${units(`${info?.address ?? ""} · ${t("landing.devices", { count: info?.deviceCount || 0 })}`)}</p><p>${t("landing.hint")}</p></div>${["staff", "admin"].map(r => `<button class="role ${r}" data-action="role:${r}" ${!info?.roles[r].set ? "disabled" : ""}><span class="circ">${ic(r === "staff" ? "users" : "shield")}</span><span class="tx"><span class="nm">${t("role." + r)}</span><span class="hint">${units(t("role." + r + ".hint"))}</span><span class="keep">${info?.roles[r].set ? ic("clock") : ic("alert")}<span>${info?.roles[r].set ? t("role.keep", { duration: t(r === "staff" ? "dur.12h" : "dur.30m") }) : t("role.unset")}</span></span></span>${ic("chevron-right", "chev")}</button>`).join("")}${preferences()}<p class="note info">${ic("info")}<span class="txt">${t("landing.lan")}</span></p>`;
    } else if (page === "login") {
      top = `<div class="row">${b("back", t("login.back"), "back", "", "chevron-left")}<span class="sp"></span>${pc}</div><h1 class="login-title">${t("login.title", { role: t("role." + role) })}</h1>`;
      body = `<div class="segs">${b("mode:pin", t("login.pin"), "", `aria-pressed="${pin}"`)}${b("mode:text", t("login.text"), "", `aria-pressed="${!pin}"`)}</div><form id="login"><label class="field"><span class="sr-only">${t("login.password")}</span><input id="secret" name="password" type="password" autocomplete="current-password" maxlength="${pin ? 8 : 64}" ${pin ? 'inputmode="numeric" pattern="[0-9]{4,8}"' : ""} required><button class="eye txt" type="button" data-action="show">${t("login.showText")}</button></label><p id="login-error" class="note danger" role="alert" hidden></p><div class="grow"></div><p class="fine">${t("login.fine")}</p>${pin ? `<div class="keypad">${[1,2,3,4,5,6,7,8,9].map(n => b("digit:" + n, n, "", 'type="button"')).join("")}${b("delete", t("login.delete"), "fn", 'type="button"')}${b("digit:0", "0", "", 'type="button"')}<button class="go" id="submit" type="submit">${t("login.submit")}</button></div>` : `<button class="btn pri wide" id="submit" type="submit">${t("login.submit")}</button>`}</form>`;
      footer = `<span>${t("login.footer")}</span>`;
    } else {
      top = `<div class="hbar"><button class="btn hid" data-action="pc" aria-labelledby="pc-host" aria-describedby="sync session-chip"><span class="l1"><b class="host" id="pc-host">${esc(info?.host || "ACC2")}</b>${ic("chevron-down")}<span id="sync" class="sync ${live ? "" : "off"}">${t(live ? "sync.live" : "sync.offline")}</span></span><span class="hmeta" id="session-chip"></span></button>${b("stop", t(busy ? "stopAll.busy" : "stopAll"), "stopall", `id="stop" aria-busy="${busy}" ${stopDisabled() ? "disabled" : ""}`, busy ? "loader" : "stop-all")}</div><p class="hwhy" id="stop-why" role="status" ${stopReason() ? "" : "hidden"}>${esc(stopReason())}</p>`;
      body = isAdmin() ? adminBody() : `<div class="strip">${["playing", "paused", "stopped", "offline", "fault"].map(k => { const n = state.devices.filter(d => status(d) === k).length; return `<span class="chip ${k === "playing" || k === "paused" ? "play" : k === "offline" ? "off" : k === "fault" ? "fault" : ""} ${n ? "" : "zero"}">${t("summary." + k, { n })}</span>`; }).join("")}</div>${unlockCard()}<div id="devices">${state.devices.map(card).join("") || `<p class="empty">${t("empty.devices")}</p>`}</div>${preferences()}`;
      footer = isAdmin() ? "" : `${b("switch", t("session.switchRole"))}${b("logout", t("session.logout"))}`;
    }
    const nav = page === "dashboard" && isAdmin() ? tabbar() : "";
    root.innerHTML = `<div class="m ${nav ? "with-tabs" : ""}"><header class="top ${page === "landing" ? "plain" : page === "dashboard" ? "bar" : ""}">${top}</header><main class="body loose">${body}</main>${footer ? `<footer class="bottom row gap2">${footer}</footer>` : ""}${nav}</div>`;
    document.getElementById("login")?.addEventListener("submit", login);
    state.devices.forEach(d => root.querySelectorAll(`[data-progress="${d.id}"]`).forEach(el => { el.style.width = Math.max(0, Math.min(100, d.motionProgress * 100)) + "%"; }));
    root.querySelectorAll("[data-bar]").forEach(el => { el.style.width = el.dataset.bar + "%"; });
    root.querySelectorAll("[data-depth]").forEach(el => { el.style.paddingLeft = 10 + Number(el.dataset.depth) * 18 + "px"; });
    const seek = document.getElementById("seek"); if (seek) paintSeek(seek);
    const grid = document.getElementById("collage"); if (grid && wp) grid.style.aspectRatio = `${wp.status.monitor.width} / ${wp.status.monitor.height}`;
    tick();
  }
  /** The slider's filled part (CSS reads `--seek`, 0–1). */
  const paintSeek = el => el.style.setProperty("--seek", Number(el.max) ? Number(el.value) / Number(el.max) : 0);
  /** A delta must not wipe a field the admin is typing in, nor a press-and-hold in progress. */
  function liveRender() {
    const typing = root.contains(document.activeElement) && ["INPUT", "SELECT", "TEXTAREA"].includes(document.activeElement.tagName);
    const formTab = isAdmin() && !view && ["schedule", "settings", "files", "wallpaper"].includes(adminTab);
    if (hold || typing || formTab) { refreshTop(); return; }
    render();
  }
  function refreshTop() {
    const stop = document.getElementById("stop"); if (stop) stop.disabled = stopDisabled();
    const sync = document.getElementById("sync"); if (sync) { sync.textContent = t(live ? "sync.live" : "sync.offline"); sync.classList.toggle("off", !live); }
    const why = document.getElementById("stop-why"), reason = stopReason();
    if (why && why.textContent !== reason) { why.hidden = !reason; why.textContent = reason; }
  }
  const stopDisabled = () => !live || !state.connection.connected || busy;
  // Why stop-all is unavailable. `retry` keeps the line away while the first socket of a login is still opening.
  const stopReason = () => !live ? (retry > 0 ? t("stopAll.offline") : "") : !state.connection.connected ? t("offline.receiver") : "";
  function unlockCard() { return `<section class="card unlock"><div class="row gap2"><div class="txt"><div class="tt">${ic("lock", "i-lock")}${ic("unlock", "i-open")}<span id="lock-title"></span></div><div class="ds" id="lock-desc"></div></div><button data-action="unlock" class="swbtn" role="switch" id="unlock" aria-label="${t("unlock.label")}"><span class="sw"></span></button></div></section>`; }

  // ── Admin shell ──────────────────────────────────────────────────────────
  const TABS = [["dashboard", "dashboard"], ["schedule", "calendar"], ["files", "folder"], ["wallpaper", "image"], ["settings", "settings"]];
  function tabbar() {
    return `<nav class="tabbar" aria-label="${esc(ta("nav.label"))}">${TABS.map(([id, icon]) => `<button class="tab" data-action="tab:${id}" ${adminTab === id ? `aria-current="${view ? "true" : "page"}"` : ""}>${ic(icon)}<span>${esc(ta("nav." + id))}</span></button>`).join("")}</nav>`;
  }
  function adminBody() {
    if (view?.kind === "device") return deviceDetail(view.id);
    if (view?.kind === "devices") return devicesView();
    if (adminTab === "schedule") return scheduleTab();
    if (adminTab === "settings") return settingsTab();
    if (adminTab === "files") return filesTab();
    if (adminTab === "wallpaper") return wallpaperTab();
    return dashboardTab();
  }
  // Playing is always shown; paused and offline only when there are any, so the tile keeps one row.
  const statusCounts = () => `<span class="stats">${["playing", "paused", "offline"].map(k => [k, state.devices.filter(d => status(d) === k).length]).filter(([k, n]) => k === "playing" || n > 0).map(([k, n]) => `<span class="stat ${k} ${n ? "" : "zero"}">${t("summary." + k, { n })}</span>`).join("")}</span>`;
  const lineText = v => v.closed ? ta("ovr.closed") : `${hm(v.openMinutes)}–${hm(v.closeMinutes)}`;
  const kindText = k => k.type === "closed" ? ta("ovr.closed") : ta("ovr.hours", { open: hm(k.openMinutes), close: hm(k.closeMinutes) });
  function today() { return ovr?.today || new Date(now()).toISOString().slice(0, 10); }
  function todayTile() {
    const date = today(), day = DAYS[(new Date(date + "T00:00:00Z").getUTCDay() + 6) % 7];
    const list = (ovr?.overrides || []).filter(o => o.enabled);
    const active = list.find(o => o.dateFrom <= date && date <= o.dateTo);
    const weekly = (draft || []).find(d => d.day === day);
    const value = active ? kindText(active.kind) : weekly ? (weekly.closed ? ta("tile.hoursClosed") : `${weekly.open}–${weekly.close}`) : ta("tile.hoursUnknown");
    const next = list.filter(o => o.dateTo >= date).sort((a, b) => a.dateFrom.localeCompare(b.dateFrom))[0];
    const sub = active ? ta("tile.hoursOverride", { title: active.title }) : next ? ta("tile.overridesNext", { count: list.length, date: next.dateFrom.slice(5).replace("-", "/"), value: kindText(next.kind) }) : ta("tile.overrides", { count: list.length });
    return { value, sub };
  }
  /** `sub` is ready-made HTML: only statusCounts() and units() (both escape) may supply it. */
  function tile(action, icon, title, value, sub, go) {
    return `<button data-action="${action}" class="card tile"><span class="hd">${ic(icon)}${esc(title)}</span><span class="v">${nb(esc(value))}</span><span class="d">${sub}</span><span class="go">${esc(go)}${ic("chevron-right")}</span></button>`;
  }
  function dashboardTab() {
    const hoursTile = todayTile(), list = sessions || [];
    const tiles = `<div class="tiles">${
      tile("view:devices", "cpu", ta("tile.devices"), ta("tile.devicesValue", { count: state.devices.filter(d => d.isConnected).length }), statusCounts(), ta("tile.devicesGo"))}${
      tile("tab:schedule", "clock", ta("tile.hours"), hoursTile.value, units(hoursTile.sub), ta("tile.hoursGo"))}${
      tile("tab:wallpaper", "image", ta("tile.wallpaper"), wpTile().value, units(wpTile().sub), ta("tile.wallpaperGo"))}${
      tile("tab:settings", "users", ta("tile.sessions"), ta("tile.sessionsValue", { count: list.length }), units(ta("tile.sessionsDetail", { staff: list.filter(s => s.role === "staff").length, admin: list.filter(s => s.role === "admin").length })), ta("tile.sessionsGo"))}</div>`;
    return `${unlockCard()}${tiles}<section class="card qlist"><div class="qhead"><h2>${esc(ta("quick.title"))}</h2>${b("view:devices", ta("quick.all"), "link", "", "", "chevron-right")}</div>${state.devices.map(quickRow).join("") || `<p class="empty">${t("empty.devices")}</p>`}</section>`;
  }
  function quickRow(d) {
    const st = status(d), action = d.motionState === "Playing" ? "pause" : "play";
    const when = st === "offline" ? t("device.neverSeen") : `${duration(d.motionCurrentTimeMs)} / ${duration(d.motionTotalTimeMs)}`;
    return `<div class="qrow ${st}"><i class="stripe"></i><button class="qtx" data-action="device:${d.id}" aria-label="${esc(ta("quick.open", { name: name(d) }))}"><span class="nm"><span class="nt">${esc(name(d))}</span>${idChip(d)}</span><span class="st">${statusTag(st)}<span class="u">${esc(when)}</span></span>${pingPills(d)}</button>${b("motion:" + d.id + ":" + action, "", "icon go", `data-device="${d.id}" aria-label="${esc(t("device." + action))}"`, action)}${b("motion:" + d.id + ":stop", "", "icon", `data-device="${d.id}" aria-label="${esc(t("device.stop"))}"`, "stop")}</div>`;
  }
  function devicesView() {
    const p = progress.scan;
    return `${b("back-view", ta("detail.back"), "back", "", "chevron-left")}<section class="card qlist"><div class="qhead"><h2>${esc(ta("devices.title"))}</h2></div>${state.devices.map(quickRow).join("") || `<p class="empty">${t("empty.devices")}</p>`}</section>
      <section class="card admin-card"><h2>${esc(ta("devices.scan"))}</h2><div class="row gap2"><label class="fld">${esc(ta("devices.scanFrom"))}<input id="scan-from" class="input" type="number" min="1" max="254" value="1"></label><label class="fld">${esc(ta("devices.scanTo"))}<input id="scan-to" class="input" type="number" min="1" max="254" value="${Math.max(1, ...state.devices.map(d => d.id), 10)}"></label></div>
      <p class="muted" id="scan-progress">${scanning && p ? esc(ta("devices.scanning", { done: p.done, total: p.total })) : ""}</p><div class="prog"><i data-bar="${scanning && p ? Math.round(p.done / Math.max(1, p.total) * 100) : 0}" id="scan-bar"></i></div>
      <div class="row gap2">${scanning ? b("scan-cancel", ta("devices.scanCancel"), "outline md") : b("scan-start", ta("devices.scanStart"), "pri md")}</div><p class="muted">${esc(ta("devices.scanNote"))}</p></section>`;
  }

  // ── Device detail ────────────────────────────────────────────────────────
  function deviceDetail(id) {
    const d = state.devices.find(x => x.id === id);
    const back = b("back-view", ta("detail.back"), "back", "", "chevron-left");
    if (!d) return `${back}<p class="empty">${esc(ta("detail.missing"))}</p>`;
    const st = status(d), tab = view.tab || "play";
    const head = `<section class="card dev ${st === "playing" ? "active" : st}"><i class="stripe"></i><div class="head"><div class="tx"><div class="nm"><span>${esc(name(d))}</span>${idChip(d)}</div><div class="st">${statusTag(st, "pill")}</div></div></div><div class="times"><span>${duration(d.motionCurrentTimeMs)}</span><span>${duration(d.motionTotalTimeMs)}</span></div><div class="prog"><i data-progress="${d.id}"></i></div><div class="facts">${powerBadge(d)}${d.motionDataCount == null ? "" : `<span class="pw">${esc(t("device.motionCount", { count: d.motionDataCount }))}</span>`}${pingBadges(d)}</div></section>`;
    const segs = `<div class="segs" role="tablist" aria-label="${esc(ta("detail.tabs"))}">${[["play", "play"], ["power", "power"], ["inspect", "activity"]].map(([k, icon]) => b("dtab:" + k, ta("detail." + k), "", `role="tab" aria-selected="${tab === k}" aria-pressed="${tab === k}"`, icon)).join("")}</div>`;
    let content = "";
    if (tab === "play") {
      const action = d.motionState === "Playing" ? "pause" : "play", total = Math.max(0, Math.round(d.motionTotalTimeMs / 1000));
      content = `<section class="card admin-card"><p class="note info">${ic("info")}<span class="txt">${esc(ta("detail.noLock"))}</span></p><div class="row gap2 transport">${b(`dmotion:${id}:${action}`, t("device." + action), "md pri", "data-live", action)}${b(`dmotion:${id}:stop`, t("device.stop"), "md outline", "data-live", "stop")}${b(`dmotion:${id}:repeat`, ta("detail.repeat"), "md outline", "data-live", "repeat")}</div>
        <label class="lbl" for="seek">${esc(ta("detail.seek"))}<b id="seek-label">${esc(duration(d.motionCurrentTimeMs))}</b></label><input id="seek" type="range" min="0" max="${total}" step="1" value="${Math.min(total, Math.round(d.motionCurrentTimeMs / 1000))}">
        ${b(`dseek:${id}`, ta("detail.seekGo"), "outline", "data-live")}${b("files:" + id, ta("detail.motions"), "rowlink", "", "list", "chevron-right")}</section>`;
    } else if (tab === "power") {
      content = `<section class="card admin-card"><p class="pstat">${ic("power")}<b>${esc(ta("power.status", { state: d.powerStatus }))}</b></p><div class="row gap2 lockrow"><div class="txt"><div class="tt">${ic("lock", "i-lock")}${ic("unlock", "i-open")}<span>${esc(ta("power.relay"))}</span></div><div class="ds muted" id="relay-desc"></div></div><button data-action="relay:${id}" class="swbtn" role="switch" id="relay" aria-label="${esc(ta("power.relay"))}"><span class="sw"></span></button></div>
        <div class="row gap2">${holdButton(id, "on", d.powerStatus === "ON")}${holdButton(id, "off", d.powerStatus === "OFF")}</div><p class="muted">${esc(ta("power.hold"))}</p><p class="note caution">${esc(ta("power.warn"))}</p>
        <div class="apart">${b("reconnect", ta("set.reconnect"), "outline")}</div></section>`;
    } else {
      const r = inspected[id];
      content = `<section class="card admin-card">${b(`inspect:${id}`, inspecting ? ta("inspect.running") : ta("inspect.run"), "pri", inspecting ? "disabled" : "", inspecting ? "loader" : "activity")}${r ? inspectView(r) : `<p>${esc(ta("inspect.hint"))}</p>`}<p class="muted">${esc(ta("inspect.readOnly"))}</p></section>`;
    }
    return `${back}${head}${segs}${content}`;
  }
  function holdButton(id, which, same) {
    return `<button class="btn hold md ${which === "off" ? "danger" : "pri"}" data-hold="${id}:${which}" ${same ? "disabled" : ""}><span class="fill" aria-hidden="true"></span>${ic("lock", "i-lock")}${ic("power", "i-on")}<span>${esc(ta("power." + which))}</span></button>`;
  }
  function inspectView(r) {
    const v = r.version || {};
    const rows = [[ta("inspect.ping"), r.device ? ta("inspect.pingValue", { ms: r.pingMs }) : ta("inspect.noAnswer")], [ta("inspect.firmware"), v.firmwareVersion || deviceErrorText(v.error) || "—"], [ta("inspect.protocol"), v.protocolVersion || "—"], [ta("inspect.kind"), v.deviceKind == null ? "—" : deviceKind(v.deviceKind)]];
    const motors = r.motorsError ? `<p class="note danger">${esc(ta("inspect.motorsError"))}</p>` : `<h3>${esc(ta("inspect.motors", { count: (r.motors || []).length }))}</h3><ul class="flist">${(r.motors || []).map(m => `<li><span class="fn">${esc(ta("inspect.motorRow", { id: m.displayId || m.id, type: m.motorType || "", status: m.isError ? ta("inspect.motorError") : m.status || "", position: Math.round(m.position ?? 0) }))}</span></li>`).join("")}</ul>`;
    return `<div class="kv">${rows.map(([k, val]) => `<div class="admin-row"><span>${esc(k)}</span><b>${esc(val)}</b></div>`).join("")}</div>${motors}`;
  }

  // ── Schedule ─────────────────────────────────────────────────────────────
  const rowBad = d => !d.closed && !(mins(d.open) < mins(d.close));
  function scheduleTab() {
    const p = progress.send;
    range ||= defaultRange();
    let weekly;
    if (!hours) weekly = `<p>${esc(t("common.loading"))}</p>`;
    else if (!hours.success || !draft) weekly = `<p class="note danger">${esc(hours.code === "store_not_selected" ? ta("hours.storeNotSelected") : ta("hours.loadFailed"))}</p>${b("hours-reload", ta("hours.reload"))}`;
    else weekly = `<p class="muted">${esc(ta(hours.fromCache ? "hours.fromCache" : "hours.fromServer"))}${hours.schedule?.storeName ? " · " + esc(hours.schedule.storeName) : ""}</p>
      <div class="hours">${draft.map((d, i) => `<div class="hrow ${rowBad(d) ? "bad" : ""}"><b>${esc(ta("day." + d.day))}</b><label class="chk"><input type="checkbox" data-h="closed:${i}" ${d.closed ? "checked" : ""}> ${esc(ta("hours.closed"))}</label><input class="input" type="time" step="60" aria-label="${esc(ta("day." + d.day) + " " + ta("hours.open"))}" data-h="open:${i}" value="${esc(d.open)}" ${d.closed ? "disabled" : ""}><span aria-hidden="true">–</span><input class="input" type="time" step="60" aria-label="${esc(ta("day." + d.day) + " " + ta("hours.close"))}" data-h="close:${i}" value="${esc(d.close)}" ${d.closed ? "disabled" : ""}></div>${rowBad(d) ? `<p class="note danger">${esc(ta("hours.badRow"))}</p>` : ""}`).join("")}</div>
      ${dirty ? `<p class="note caution">${esc(ta("hours.unsaved"))}</p>` : ""}
      <div class="row gap2">${b("hours-reload", ta("hours.reload"), "outline md")}${b("hours-save", ta("hours.save"), "pri md")}</div>
      <label class="lbl">${esc(ta("hours.range"))}</label><div class="row gap2"><input id="range-from" class="input" type="number" min="1" max="254" value="${range.from}" aria-label="${esc(ta("devices.scanFrom"))}"><span aria-hidden="true">~</span><input id="range-to" class="input" type="number" min="1" max="254" value="${range.to}" aria-label="${esc(ta("devices.scanTo"))}"></div>
      <div class="row gap2">${b("hours-compare", ta("hours.compare"), "outline md")}${b("hours-send", ta("hours.send"), "pri md")}</div>
      <p class="muted" id="send-progress">${p && p.done < p.total ? esc(ta("hours.sending", { done: p.done, total: p.total })) : ""}</p><p class="muted">${esc(ta("hours.steps"))}</p>${compareView()}`;
    const list = ovr?.overrides || [];
    const overrides = `<section class="card admin-card"><div class="qhead"><h2>${esc(ta("ovr.title"))}</h2>${b("ovr-add", ta("ovr.add"), "pri sm", "", "plus")}</div>${ovr ? (list.length ? list.map(overrideRow).join("") : `<p>${esc(ta("ovr.empty"))}</p>`) : `<p>${esc(t("common.loading"))}</p>`}${b("ovr-reconcile", ta("ovr.reconcile"), "outline")}</section>`;
    return `<section class="card admin-card"><h2>${esc(ta("hours.title"))}</h2>${weekly}</section>${overrides}`;
  }
  function compareView() {
    if (!compareResults) return "";
    if (!compareResults.length) return `<p>${esc(ta("compare.none"))}</p>`;
    return `<h3>${esc(ta("compare.title"))}</h3><ul class="flist">${compareResults.map(r => { const days = (r.days || []).filter(d => d.isDiff).map(d => ta("day." + d.dayOfWeek)).join(", "); return `<li><span class="fn">${esc(t("device.defaultName", { id: r.deviceId }))}${days ? " · " + esc(ta("compare.days", { days })) : ""}</span><span class="tag ${r.status}">${esc(ta("compare." + (["match", "diff"].includes(r.status) ? r.status : "error")))}</span></li>`; }).join("")}</ul>`;
  }
  function overrideRow(o) {
    const scope = o.scope.type === "all" ? ta("ovr.scopeAll") : ta("ovr.scopeSome", { ids: (o.scope.deviceIds || []).join(", ") });
    const excluded = (o.conflictExclusions || []).map(e => e.deviceId).join(", ");
    return `<div class="orow"><div class="tx"><b>${esc(o.title)}</b><span class="muted">${esc(o.dateFrom === o.dateTo ? o.dateFrom : o.dateFrom + " ~ " + o.dateTo)} · ${esc(kindText(o.kind))}</span><span class="muted">${esc(scope)}${excluded ? " · " + esc(ta("ovr.excluded", { ids: excluded })) : ""}</span></div>
      <button data-action="ovr-toggle:${esc(o.id)}" class="swbtn" role="switch" aria-checked="${o.enabled}" aria-label="${esc(ta("ovr.enabledLabel", { title: o.title }))}"><span class="sw"></span></button>${b("ovr-edit:" + esc(o.id), ta("ovr.edit"), "sm")}${b("ovr-delete:" + esc(o.id), ta("ovr.delete"), "sm")}</div>`;
  }
  function draftFrom(result) {
    const days = result?.schedule?.days || [];
    return DAYS.map(day => { const d = days.find(x => x.dayOfWeek === day) || { openMinutes: 0, closeMinutes: 0 }; const closed = d.openMinutes === 0 && d.closeMinutes === 0; return { day, closed, open: hm(closed ? 600 : d.openMinutes), close: hm(closed ? 1320 : d.closeMinutes) }; });
  }
  const draftDays = () => draft.map(d => ({ dayOfWeek: d.day, openMinutes: d.closed ? 0 : mins(d.open), closeMinutes: d.closed ? 0 : mins(d.close) }));
  function defaultRange() {
    const ids = state.devices.map(d => d.id);
    return { from: ids.length ? Math.min(...ids) : 1, to: ids.length ? Math.max(...ids) : 1 };
  }
  async function loadSchedule(force) {
    const [h, o] = await Promise.all([api("/schedule"), api("/schedule/overrides")]);
    if (force || !dirty) { hours = h; draft = h.success ? draftFrom(h) : null; dirty = false; }
    ovr = o;
  }
  function readRange() {
    const from = Number(document.getElementById("range-from")?.value), to = Number(document.getElementById("range-to")?.value);
    if (![from, to].every(n => Number.isInteger(n) && n >= 1 && n <= 254)) { toast(ta("devices.scanRange"), "error"); return null; }
    range = { from: Math.min(from, to), to: Math.max(from, to) };
    return range;
  }
  async function sendHours(choice) {
    const r = range;
    progress.send = { done: 0, total: r.to - r.from + 1 };
    try {
      const result = await api("/schedule/sync", "POST", { days: draftDays(), startId: r.from, endId: r.to, ...(choice ? { choice } : {}) });
      const failed = result.results.filter(x => !x.success);
      toast(failed.length ? ta("hours.sentSome", { ok: result.results.length - failed.length, failed: failed.length, ids: failed.map(x => x.deviceId).join(", ") }) : ta("hours.sent", { ok: result.results.length }), failed.length ? "warn" : "ok");
      ovr = await api("/schedule/overrides");
    } catch (e) {
      if (e.error === "conflict") { conflictAsk = { devices: e.devices, choice: "keepOverrides" }; showConflict(); }
      else toast(errText(e), "error");
    } finally { delete progress.send; render(); }
  }
  function showConflict() {
    const { devices, choice } = conflictAsk, count = devices.length;
    const radio = (value, title, body, rec) => `<label class="opt"><input type="radio" name="conflict" value="${value}" ${choice === value ? "checked" : ""}><span><b>${esc(title)}</b>${rec ? ` <span class="tag">${esc(ta("conflict.recommended"))}</span>` : ""}<br><span class="muted">${esc(body)}</span></span></label>`;
    dialog.innerHTML = `<h2>${esc(count === 1 ? ta("conflict.titleOne") : ta("conflict.titleMany", { count }))}</h2><p>${esc(ta("conflict.desc", { count }))}</p>
      <ul class="flist">${devices.map(d => `<li><span class="fn"><b>${esc(ta("conflict.device", { id: d.deviceId, count: new Set(d.lines.map(l => l.overrideId)).size }))}</b><br>${d.lines.map(l => esc(ta("conflict.line", { day: ta("day." + l.day), date: l.date, title: l.title, value: lineText(l.value) }))).join("<br>")}</span></li>`).join("")}</ul>
      <div class="opts">${radio("keepOverrides", ta("conflict.keep"), ta("conflict.keepBody"), true)}${radio("overwriteExclude", ta("conflict.overwrite"), ta("conflict.overwriteBody"))}</div>
      <div class="row gap2">${b("close", ta("confirm.cancel"))}${b("conflict-send", ta("conflict.confirm"), "pri")}</div>`;
    dialog.showModal();
  }
  function overrideForm(o) {
    const input = o ? { ...o } : { id: null, title: "", kind: { type: "closed" }, dateFrom: today(), dateTo: today(), scope: { type: "all" }, enabled: true };
    const pick = input.scope.type === "include" ? input.scope.deviceIds || [] : [];
    const hoursKind = input.kind.type === "hours";
    dialog.innerHTML = `<h2>${esc(ta(o ? "ovr.formTitleEdit" : "ovr.formTitleNew"))}</h2><form id="ovr-form" data-id="${esc(input.id || "")}" class="form">
      <label class="fld">${esc(ta("ovr.name"))}<input class="input" name="title" maxlength="60" value="${esc(input.title)}" placeholder="${esc(ta("ovr.namePlaceholder"))}"></label>
      <div class="row gap2"><label class="fld">${esc(ta("ovr.from"))}<input class="input" type="date" name="from" value="${esc(input.dateFrom)}"></label><label class="fld">${esc(ta("ovr.to"))}<input class="input" type="date" name="to" value="${esc(input.dateTo)}"></label></div>
      <fieldset><legend>${esc(ta("ovr.kind"))}</legend><label class="opt"><input type="radio" name="kind" value="closed" ${hoursKind ? "" : "checked"}> ${esc(ta("ovr.closed"))}</label><label class="opt"><input type="radio" name="kind" value="hours" ${hoursKind ? "checked" : ""}> ${esc(ta("ovr.kindHours"))}</label>
      <div class="row gap2"><label class="fld">${esc(ta("hours.open"))}<input class="input" type="time" name="open" value="${hm(hoursKind ? input.kind.openMinutes : 600)}"></label><label class="fld">${esc(ta("hours.close"))}<input class="input" type="time" name="close" value="${hm(hoursKind ? input.kind.closeMinutes : 1320)}"></label></div></fieldset>
      <fieldset><legend>${esc(ta("ovr.scope"))}</legend><label class="opt"><input type="radio" name="scope" value="all" ${pick.length || input.scope.type === "include" ? "" : "checked"}> ${esc(ta("ovr.scopeAll"))}</label><label class="opt"><input type="radio" name="scope" value="include" ${input.scope.type === "include" ? "checked" : ""}> ${esc(ta("ovr.scopePick"))}</label>
      <div class="picks">${state.devices.map(d => `<label class="chk"><input type="checkbox" name="dev" value="${d.id}" ${pick.includes(d.id) ? "checked" : ""}> ${esc(name(d))}${name(d) === t("device.defaultName", { id: d.id }) ? "" : ` (${d.id})`}</label>`).join("")}</div></fieldset>
      <label class="chk"><input type="checkbox" name="enabled" ${input.enabled ? "checked" : ""}> ${esc(ta("ovr.enabled"))}</label>
      <p id="ovr-error" class="note danger" role="alert" hidden></p>
      <div class="row gap2">${b("close", ta("confirm.cancel"), "outline", 'type="button"')}<button class="btn pri" type="submit">${esc(ta("ovr.save"))}</button></div></form>`;
    dialog.showModal();
    document.getElementById("ovr-form").addEventListener("submit", saveOverride);
  }
  function overrideError(error) {
    const key = { invalidHours: "invalidHours", invalidDates: "invalidDates", noDevices: "noDevices", overlap: "overlap", notFound: "notFound", storage: "storage" }[error?.code] || "other";
    return ta("ovr.err." + key, { title: error?.title || "" });
  }
  async function saveOverride(event) {
    event.preventDefault();
    const form = event.target, f = new FormData(form), errorEl = document.getElementById("ovr-error");
    const fail = text => { errorEl.hidden = false; errorEl.textContent = text; };
    const title = String(f.get("title") || "").trim();
    if (!title) return fail(ta("ovr.err.title"));
    const kind = f.get("kind") === "hours" ? { type: "hours", openMinutes: mins(f.get("open")), closeMinutes: mins(f.get("close")) } : { type: "closed" };
    if (kind.type === "hours" && !(kind.openMinutes < kind.closeMinutes)) return fail(ta("ovr.err.invalidHours"));
    const ids = f.getAll("dev").map(Number);
    const scope = f.get("scope") === "include" ? { type: "include", deviceIds: ids } : { type: "all" };
    if (scope.type === "include" && !ids.length) return fail(ta("ovr.err.noDevices"));
    const input = { id: form.dataset.id || null, title, kind, dateFrom: f.get("from"), dateTo: f.get("to"), scope, enabled: f.get("enabled") === "on" };
    try {
      const result = await api("/schedule/overrides", "POST", { input });
      if (result.error) return fail(overrideError(result.error));
      dialog.close(); toast(ta("ovr.saved"), "ok"); ovr = await api("/schedule/overrides"); render();
    } catch (e) { fail(errText(e)); }
  }

  // ── Settings ─────────────────────────────────────────────────────────────
  function settingsTab() {
    const list = sessions ? (sessions.length ? sessions.map(s => `<div class="admin-row"><span>${esc(ta("set.sessionRow", { role: t("role." + s.role + ".short"), label: s.label, remaining: duration(Date.parse(s.expiresAt) - now()) }))}</span>${s.current ? `<span class="tag">${esc(ta("set.current"))}</span>` : b(`end-session:${esc(s.id)}:${s.role}`, ta("set.end"), "sm")}</div>`).join("") : `<p>${esc(ta("set.noSessions"))}</p>`) : `<p>${esc(t("common.loading"))}</p>`;
    const st = store?.store, pc = store?.pc, conn = store?.connection || state.connection;
    const storeCard = st ? `<p>${esc(st.storeName ? ta("set.storeName", { name: st.storeName }) : ta("set.storeNone"))}</p><p>${esc(ta("set.apiKey", { state: ta(st.apiKeyPresent ? "set.apiKeySet" : "set.apiKeyMissing") }))}</p><p>${esc(ta("set.sync", { state: ta(st.syncEnabled ? "set.on" : "set.off") }))}</p>` : `<p>${esc(t("common.loading"))}</p>`;
    const report = testReport ? `<p class="note ${testReport.overall === "pass" ? "info" : testReport.overall === "warn" ? "caution" : "danger"}">${esc(ta("set.test." + (["pass", "warn", "fail", "cancelled"].includes(testReport.overall) ? testReport.overall : "fail")))}</p><ul class="flist">${(testReport.steps || []).map(s => `<li><span class="fn">${esc(ta("set.testStep", { id: s.id, status: s.status }))}</span></li>`).join("")}</ul>` : "";
    const receiver = conn.virtualMode ? ta("set.receiverVirtual") : conn.connected ? ta("set.receiverOn") : ta("set.receiverOff");
    const auditList = audit ? (audit.length ? `<ul class="flist">${audit.slice().reverse().map(e => `<li><span class="fn">${esc(new Date(e.ts).toLocaleString(lang === "zh" ? "zh-CN" : lang, { hour12: false }))} · ${esc(e.event)}${e.clientLabel ? " · " + esc(e.clientLabel) : ""}</span></li>`).join("")}</ul>` : `<p>${esc(ta("set.auditEmpty"))}</p>`) : b("audit-load", ta("set.auditShow"));
    const pcOnly = ["apiKey", "com", "update", "startup", "picker", "lanWeb", "diag"].map(k => `<li><span class="fn">${esc(ta("set.pcOnly." + k))}</span></li>`).join("");
    return `<section class="card admin-card"><h2>${esc(ta("set.sessions"))}</h2>${list}</section>
      <section class="card admin-card"><h2>${esc(ta("set.pc"))}</h2>${pc ? `<p>${esc(ta("set.pcRow", { host: pc.host, address: pc.address || "", port: pc.port }))}</p><p>${esc(ta("set.pcVersion", { version: pc.version, count: pc.devices }))}</p>` : `<p>${esc(t("common.loading"))}</p>`}</section>
      <section class="card admin-card"><h2>${esc(ta("set.store"))}</h2>${storeCard}${b("store-test", testing ? ta("set.testing") : ta("set.test"), "outline", testing ? "disabled" : "")}${report}</section>
      <section class="card admin-card"><h2>${esc(ta("set.receiver"))}</h2><p><b>${esc(receiver)}</b></p><div class="row gap2">${b("reconnect", ta("set.reconnect"), "outline md")}${b("disconnect", ta("set.disconnect"), "outline md")}</div></section>
      <section class="card admin-card"><h2>${esc(ta("set.audit"))}</h2>${auditList}</section>
      <section class="card admin-card"><h2>${esc(ta("set.pcOnly"))}</h2><ul class="flist">${pcOnly}</ul></section>
      <section class="card admin-card"><h2>${esc(ta("set.account"))}</h2>${preferences()}<div class="row gap2">${b("switch", t("session.switchRole"), "outline md")}${b("logout", t("session.logout"), "outline md")}</div></section>`;
  }
  async function loadSettings() {
    const [s, st] = await Promise.all([api("/sessions"), api("/store")]);
    sessions = s.sessions; store = st;
  }
  async function loadDashboard() {
    const [s, o, h, w] = await Promise.all([api("/sessions"), api("/schedule/overrides"), hours ? Promise.resolve(hours) : api("/schedule"), api("/wallpaper").catch(() => null)]);
    sessions = s.sessions; ovr = o; if (!dirty) { hours = h; draft = h.success ? draftFrom(h) : null; } if (w) wp = w;
  }
  /** A yes/no sheet; resolves `true` on 계속. */
  function ask(body, okLabel = ta("confirm.ok"), danger = false) {
    dialog.innerHTML = `<h2>${esc(ta("confirm.title"))}</h2><p>${esc(body)}</p><div class="row gap2">${b("ask-no", ta("confirm.cancel"))}${b("ask-yes", okLabel, danger ? "danger" : "pri")}</div>`;
    dialog.showModal();
    return new Promise(resolve => { confirmResolve = resolve; });
  }
  /** The device already holds something: asks how to send `file`, then sends it that way. Cancel sends nothing. */
  async function askMotionStart({ deviceId, name, file }, c) {
    const of = c.state.startsWith("other") ? c.heldTotalBytes : c.totalBytes;
    const vars = { name, held: c.heldBytes.toLocaleString(), total: of.toLocaleString(), percent: of ? Math.floor(c.heldBytes / of * 100) : 0 };
    const over = `&start=over&heldTotalBytes=${c.heldTotalBytes}&heldCrc32=${c.heldCrc32}`;
    confirmResolve?.(false);
    let start = null;
    if (c.state === "resumable") {
      dialog.innerHTML = `<h2>${esc(ta("motion.resume.title"))}</h2><p>${esc(ta("motion.resume.body", vars))}</p><div class="row gap2">${b("ask-no", ta("confirm.cancel"))}${b("ask-over", ta("motion.resume.over"))}${b("ask-yes", ta("motion.resume.yes"), "pri", "autofocus")}</div>`;
      dialog.showModal();
      const answer = await new Promise(resolve => { confirmResolve = resolve; });
      start = answer === "over" ? over : answer ? "&start=resume" : null;
    } else if (c.state === "alreadyStored") {
      const body = ta("motion.stored", vars) + (c.heldBytes ? " " + ta("motion.storedAlsoHeld") : "");
      if (await ask(body, ta("motion.sendAgain"))) start = over;
    } else {
      const other = c.state.startsWith("other");
      const body = other ? ta("motion.other", vars) + (c.state === "otherPartialActive" ? " " + ta("motion.otherActive") : "") : ta(c.state === "mismatch" ? "motion.mismatch" : "motion.nothingHeld", vars);
      if (await ask(body, ta(other ? "motion.replace" : "motion.resume.over"), other)) start = over;
    }
    if (start) await putMotion(deviceId, name, file, start);
  }


  // ── Files (spec §6.3 Admin › 파일: device picker → 장치 파일 · 모션 파일) ─────────
  const MAX_MOTION = 2 * 1024 * 1024;
  const size = n => n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} B`;
  const when = iso => new Date(iso).toLocaleString(lang === "zh" ? "zh-CN" : lang, { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
  const filePath = path => `/devices/${fdev}/files/content?path=${encodeURIComponent(path)}`;
  function filesTab() {
    if (fdev == null) {
      const rows = state.devices.map(d => `<div class="qrow ${status(d)}"><i class="stripe"></i><button class="qtx" data-action="fdev:${d.id}"><span class="nm"><span class="nt">${esc(name(d))}</span>${idChip(d)}</span><span class="st">${statusTag(status(d))}</span></button>${ic("chevron-right", "chev")}</div>`).join("");
      return `<section class="card qlist"><div class="qhead"><h2>${esc(ta("files.pick"))}</h2></div>${rows || `<p class="empty">${t("empty.devices")}</p>`}</section><p class="muted">${esc(ta("files.pickHint"))}</p>`;
    }
    const d = state.devices.find(x => x.id === fdev);
    const head = `${b("fdev-back", ta("files.otherDevice"), "back", "", "chevron-left")}<h2 class="ftitle">${esc(d ? name(d) : t("device.defaultName", { id: fdev }))}</h2>`;
    if (editor) return head + editorView();
    const segs = `<div class="segs" role="tablist" aria-label="${esc(ta("files.tabs"))}">${["tree", "motions"].map(k => b("fview:" + k, ta("files.tab." + k), "", `role="tab" aria-selected="${fview === k}" aria-pressed="${fview === k}"`)).join("")}</div>`;
    return head + segs + (fview === "tree" ? treeView() : motionsView());
  }
  function treeView() {
    let rows = "";
    const walk = (parent, depth) => (ftree || []).map((e, i) => [e, i]).filter(([e]) => parent < 0 ? e.parentIndex < 0 : e.parentIndex === parent)
      .sort(([a], [z]) => (z.isDirectory - a.isDirectory) || a.name.localeCompare(z.name))
      .forEach(([e, i]) => {
        const open = fopen.has(e.path);
        rows += `<li><button class="frow" data-depth="${depth}" data-action="${e.isDirectory ? "fdir" : "fopen"}:${i}" ${e.isDirectory ? `aria-expanded="${open}"` : ""}><span class="fi">${ic(e.isDirectory ? (open ? "chevron-down" : "chevron-right") : "file")}</span><span class="fn">${esc(e.name)}</span>${e.isDirectory ? "" : `<span class="sz">${esc(size(e.size))}</span>`}</button></li>`;
        if (e.isDirectory && open) walk(i, depth + 1);
      });
    walk(-1, 0);
    const body = ftree ? (rows ? `<ul class="flist ftree">${rows}</ul>` : `<p class="empty">${esc(ta("files.empty"))}</p>`) : `<p>${esc(t("common.loading"))}</p>`;
    return `<section class="card admin-card"><div class="qhead"><h2>${esc(ta("files.tree"))}</h2>${b("ftree-reload", ta("files.reload"), "sm", fbusy ? "disabled" : "")}</div>${body}<p class="muted">${esc(ta("files.treeHint"))}</p></section>`;
  }
  function editorView() {
    const e = editor;
    const warn = e.blocked ? `<p class="note danger">${esc(ta(e.truncated ? "files.truncated" : "files.unreadable", { received: e.received, size: e.size }))}</p>` : "";
    return `<section class="card admin-card editor"><h2 class="fpath">${esc(e.path)}</h2>${warn}<label class="sr-only" for="editor">${esc(ta("files.editorLabel", { path: e.path }))}</label><textarea id="editor" class="input code" spellcheck="false" autocapitalize="off" autocomplete="off" ${e.blocked ? "readonly" : ""}>${esc(e.draft)}</textarea>
      ${b("fsave", ta("files.save"), "pri md wide", e.blocked ? "disabled" : "data-live")}<div class="row gap2">${b("fclose", ta("files.close"), "outline md")}${b("freread", ta("files.reread"), "outline md")}</div><p class="muted">${esc(ta("files.saveHint"))}</p></section>`;
  }
  function motionsView() {
    const list = mlist ? (mlist.length ? `<ul class="flist">${mlist.map(f => `<li><span class="fn">${esc(f.name)}</span><span class="sz">${esc(size(f.size))}</span></li>`).join("")}</ul>` : `<p>${esc(t("motions.empty"))}</p>`) : `<p>${esc(t("common.loading"))}</p>`;
    const mine = transfer && transfer.deviceId === fdev;
    const othersBusy = other && Date.now() - other.at < 5000 && (other.total == null || other.done < other.total);
    const pct = mine && transfer.total ? Math.round(transfer.done / transfer.total * 100) : 0;
    const prog = mine ? `<p class="muted" id="mprog">${esc(transferText())}</p><div class="prog"><i id="mbar" data-bar="${pct}"></i></div>${transfer.stage === "device" ? b("mcancel", ta("motion.cancel"), "outline md") : ""}` : othersBusy ? `<p class="note caution">${esc(ta("motion.otherBusy"))}</p>` : "";
    return `<section class="card admin-card"><div class="qhead"><h2>${esc(ta("motion.list"))}</h2>${b("mreload", ta("files.reload"), "sm")}</div>${list}</section>
      <section class="card admin-card"><h2>${esc(ta("motion.upload"))}</h2><label class="btn outline md filepick">${esc(ta("motion.pick"))}<input type="file" id="mfile" hidden></label><p class="muted">${esc(mfile ? ta("motion.chosen", { name: mfile.name, size: size(mfile.size) }) : ta("motion.none"))}</p>
      <label class="fld">${esc(ta("motion.name"))}<input id="mname" class="input" maxlength="64" autocapitalize="off" value="${esc(mname)}"></label>
      ${b("mupload", ta("motion.send"), "pri md", !mfile || transfer ? "disabled" : "data-live")}${prog}<p class="muted">${esc(ta("motion.busyNote"))}</p><p class="muted">${esc(ta("motion.limit", { size: size(MAX_MOTION) }))}</p></section>`;
  }
  function transferText() {
    return transfer.stage === "upload" ? ta("motion.toPc", { done: size(transfer.done), total: size(transfer.total) }) : ta("motion.toDevice", { done: size(transfer.done), total: size(transfer.total || 0) });
  }
  function showTransfer() {
    const text = document.getElementById("mprog"), bar = document.getElementById("mbar");
    if (text) text.textContent = transferText();
    if (bar) bar.style.width = (transfer.total ? Math.round(transfer.done / transfer.total * 100) : 0) + "%";
  }
  async function loadTree() {
    if (fdev == null) return;
    fbusy = true;
    try { ftree = (await api(`/devices/${fdev}/files`)).entries; } catch (e) { ftree = ftree || []; toast(e.error === "busy" ? ta("files.busy") : errText(e), "error"); } finally { fbusy = false; }
  }
  async function loadMotions() {
    if (fdev == null) return;
    try { mlist = (await api(`/devices/${fdev}/motions`)).files; } catch (e) { mlist = mlist || []; toast(errText(e), "error"); }
  }
  async function openFile(path) {
    fbusy = true;
    try {
      const r = await api(filePath(path));
      editor = { path, hash: r.hash, original: r.content.replace(/\r\n/g, "\n"), draft: r.content.replace(/\r\n/g, "\n"), blocked: r.saveBlocked, truncated: r.isTruncated, size: r.deviceFileSize, received: r.receivedBytes };
    } catch (e) { toast(e.error === "busy" ? ta("files.busy") : errText(e), "error"); } finally { fbusy = false; }
  }
  /** Changed lines, `-` old / `+` new, by the longest common subsequence of lines. */
  function lineDiff(a, z) {
    const x = a.split("\n"), y = z.split("\n"), n = x.length, m = y.length, out = [];
    if (n * m > 400000) return x.join() === y.join() ? [] : [["±", ta("files.bigDiff")]];
    const L = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = x[i] === y[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    let i = 0, j = 0;
    while (i < n && j < m) { if (x[i] === y[j]) { i++; j++; } else if (L[i + 1][j] >= L[i][j + 1]) out.push(["-", x[i++]]); else out.push(["+", y[j++]]); }
    while (i < n) out.push(["-", x[i++]]); while (j < m) out.push(["+", y[j++]]);
    return out;
  }
  async function saveFile() {
    const e = editor, draftText = document.getElementById("editor")?.value ?? e.draft; e.draft = draftText;
    const diff = lineDiff(e.original, draftText);
    if (!diff.length) { toast(ta("files.noChanges")); return; }
    const lines = diff.slice(0, 12).map(([k, line]) => `${k} ${line}`).join("\n") + (diff.length > 12 ? "\n…" : "");
    if (!await ask(ta("files.saveConfirm", { path: e.path, count: diff.length }) + "\n\n" + lines, ta("files.save"))) return;
    try {
      const r = await api(filePath(e.path), "PUT", { content: draftText, expectedHash: e.hash });
      if (r.saved) { toast(ta("files.saved", { path: e.path }), "ok"); await openFile(e.path); }
      else toast(ta("files.saveFailed", { detail: deviceErrorText(r.detail) || r.outcome || "" }), "error");
    } catch (err) {
      if (err.error === "conflict") { if (await ask(ta("files.conflict"), ta("files.reread"))) await openFile(e.path); }
      else if (err.error === "saveBlocked") { toast(ta("files.blocked"), "error"); await openFile(e.path); }
      else toast(err.error === "busy" ? ta("files.busy") : errText(err), "error");
    }
    render();
  }
  /** `PUT` of a raw file with upload progress (fetch has none). */
  function upload(path, blob, type, onProgress) {
    return new Promise((resolve, reject) => {
      const x = new XMLHttpRequest();
      x.open("PUT", "/api" + path); x.setRequestHeader("X-ACC-Request", "1"); x.setRequestHeader("Content-Type", type);
      x.upload.onprogress = ev => { if (ev.lengthComputable) onProgress?.(ev.loaded, ev.total); };
      x.onload = () => {
        let data = null; try { data = JSON.parse(x.responseText || "null"); } catch { data = null; }
        if (x.status >= 200 && x.status < 300) resolve(data);
        else { if (x.status === 401 && session) end(t("session.expired")); reject({ status: x.status, ...(data || {}) }); }
      };
      x.onerror = () => reject({ status: 0 });
      x.send(blob);
    });
  }
  async function sendMotion() {
    const file = mfile, target = (document.getElementById("mname")?.value || mname).trim(); mname = target;
    if (!file) return;
    if (file.size > MAX_MOTION) { toast(ta("files.err.tooLarge"), "error"); return; }
    if (!file.size) { toast(ta("files.err.empty"), "error"); return; }
    if (!target || target.startsWith(".") || /[\/\\\u0000-\u001f]/.test(target)) { toast(ta("files.err.badName"), "error"); return; }
    if ((mlist || []).some(f => f.name === target) && !await ask(ta("motion.overwrite", { name: target }), ta("motion.send"), true)) return;
    await putMotion(fdev, target, file);
  }
  /** `start`: the user's answer as query parameters; without it a device that holds something is left alone and asked about. */
  async function putMotion(id, name, file, start = "") {
    if (transfer) { toast(ta("motion.busy"), "error"); return; }
    const sent = transfer = { deviceId: id, path: "Motion/" + name, name, file, stage: "upload", done: 0, total: file.size }; render();
    try {
      await upload(`/devices/${id}/motions?name=${encodeURIComponent(name)}${start}`, file, "application/octet-stream", (done, total) => { if (transfer === sent) { sent.done = done; sent.total = total; showTransfer(); } });
      if (transfer === sent) { transfer.stage = "device"; transfer.done = 0; transfer.total = file.size; }
    } catch (e) { if (transfer === sent) transfer = null; toast(e.error === "busy" ? ta("motion.busy") : errText(e), "error"); }
    render();
  }

  // ── Wallpaper (spec §6.3 Admin › 바탕화면) ───────────────────────────────
  const FITS = ["fill", "fit", "stretch", "center", "tile", "span"];
  function wpTile() {
    const c = wp?.status?.current;
    if (!wp) return { value: "—", sub: t("common.loading") };
    return c ? { value: c.collageCount ? ta("tile.wpCollage", { count: c.collageCount }) : ta("tile.wpPhoto"), sub: ta("tile.wpApplied", { time: when(c.appliedAt) }) } : { value: ta("tile.wpNone"), sub: ta("tile.wpHint") };
  }
  function wallpaperTab() {
    if (!wp) return `<section class="card admin-card"><h2>${esc(ta("nav.wallpaper"))}</h2><p>${esc(t("common.loading"))}</p></section>`;
    const s = wp.status, c = s.current, blocked = !s.supported || s.policyLocked;
    const notes = !s.supported ? `<p class="note danger">${esc(ta("wp.err.unsupported"))}</p>` : s.policyLocked ? `<p class="note danger">${esc(ta("wp.err.locked"))}</p>` : "";
    const current = `<section class="card admin-card"><h2>${esc(ta("wp.current"))}</h2>${c?.preview ? `<img class="wp-prev" src="${esc(c.preview)}" alt="${esc(ta("wp.previewAlt"))}">` : ""}<p>${esc(!c ? ta("wp.none") : c.collageCount ? ta("wp.appliedCollage", { time: when(c.appliedAt), count: c.collageCount }) : ta("wp.appliedFile", { time: when(c.appliedAt), name: c.fileName }))}</p></section>`;
    let k = 0;
    const grid = wpPhotos.length ? `<div class="collage" id="collage">${s.layouts[wpPhotos.length - 1].map(cols => `<div class="crow">${Array.from({ length: cols }, () => { const i = k++; return `<div class="cell"><img src="${esc(wpPhotos[i].url)}" alt="${esc(ta("wp.photoAlt", { n: i + 1 }))}"><span class="cn">${i + 1}</span></div>`; }).join("")}</div>`).join("")}</div>
      <ul class="flist">${wpPhotos.map((p, i) => `<li><span class="fn">${i + 1}. ${esc(p.file.name)}</span>${b("wp-up:" + i, "", "sm", `aria-label="${esc(ta("wp.up", { n: i + 1 }))}" ${i === 0 || wpBusy ? "disabled" : ""}`, "arrow-up")}${b("wp-down:" + i, "", "sm", `aria-label="${esc(ta("wp.down", { n: i + 1 }))}" ${i === wpPhotos.length - 1 || wpBusy ? "disabled" : ""}`, "arrow-down")}${b("wp-del:" + i, "", "sm", `aria-label="${esc(ta("wp.remove", { n: i + 1 }))}" ${wpBusy ? "disabled" : ""}`, "x")}</li>`).join("")}</ul>` : "";
    const pick = `<section class="card admin-card"><h2>${esc(ta("wp.pick"))}</h2><p>${esc(ta("wp.pickHint"))}</p><label class="btn outline md filepick ${blocked || wpBusy || wpPhotos.length >= s.maxPhotos ? "off" : ""}">${esc(ta("wp.choose", { count: wpPhotos.length, max: s.maxPhotos }))}<input type="file" id="wpfile" accept="image/*" multiple hidden ${blocked || wpBusy ? "disabled" : ""}></label>${grid}
      <p class="muted" id="wp-step">${esc(wpBusy === "upload" || wpBusy === "apply" ? ta(wpBusy === "apply" ? "wp.applying" : "wp.uploading", { n: 1, count: wpPhotos.length }) : "")}</p>${b("wp-apply", ta("wp.apply"), "pri md", !wpPhotos.length || blocked || wpBusy ? "disabled" : "")}<p class="muted">${esc(ta("wp.applyHint"))}</p></section>`;
    const fit = `<section class="card admin-card"><label class="fld">${esc(ta("wp.fit"))}<select id="wpfit" class="input" ${blocked || wpBusy ? "disabled" : ""}>${FITS.map(f => `<option value="${f}" ${s.fitMode === f ? "selected" : ""}>${esc(ta("wp.fit." + f))}</option>`).join("")}</select></label><p class="muted">${esc(ta("wp.fitHint"))}</p></section>`;
    const restore = `<section class="card admin-card"><h2>${esc(ta("wp.restoreTitle"))}</h2><p>${esc(s.hasBackup ? ta("wp.backupAt", { time: when(s.backupAt) }) : ta("wp.noBackup"))}</p>${b("wp-restore", ta("wp.restore"), "outline md", !s.hasBackup || blocked || wpBusy ? "disabled" : "")}</section>`;
    return `${notes}${current}${pick}${fit}${restore}<p class="note info">${esc(ta("wp.qrNote"))}</p>`;
  }
  async function loadWallpaper() { try { wp = await api("/wallpaper"); } catch (e) { toast(wpError(e), "error"); } }
  function wpError(e) {
    const codes = { WALLPAPER_UNSUPPORTED: "unsupported", WALLPAPER_POLICY_LOCKED: "locked", WALLPAPER_NO_BACKUP: "noBackup", WALLPAPER_BACKUP_MISSING: "backupMissing", WALLPAPER_UNSUPPORTED_FORMAT: "format", WALLPAPER_DECODE: "format", WALLPAPER_TOO_LARGE: "tooLarge" };
    if (e?.error === "wallpaper") return ta("wp.err." + (codes[e.code] || "failed"));
    if (["format", "tooLarge", "missing", "busy"].includes(e?.error)) return ta("wp.err." + e.error);
    return errText(e);
  }
  function addPhotos(files) {
    const room = (wp?.status.maxPhotos || 6) - wpPhotos.length, list = [...files].filter(f => f.type.startsWith("image/") || /\.(jpe?g|png|webp)$/i.test(f.name));
    if (list.length > room) toast(ta("wp.tooMany", { max: wp?.status.maxPhotos || 6 }), "warn");
    list.slice(0, Math.max(0, room)).forEach(file => wpPhotos.push({ file, url: URL.createObjectURL(file) }));
    render();
  }
  function clearPhotos() { wpPhotos.forEach(p => URL.revokeObjectURL(p.url)); wpPhotos = []; }
  /** Scales a photo down to 2560 px on its long side, as a JPEG (the QR page does the same). */
  async function shrink(file) {
    try {
      const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
      const scale = Math.min(1, 2560 / Math.max(bmp.width, bmp.height)), c = document.createElement("canvas");
      c.width = Math.max(1, Math.round(bmp.width * scale)); c.height = Math.max(1, Math.round(bmp.height * scale));
      c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height); bmp.close?.();
      return await new Promise((resolve, reject) => c.toBlob(blob => blob ? resolve(blob) : reject({ error: "format" }), "image/jpeg", 0.9));
    } catch { return file; }
  }
  async function applyWallpaper() {
    const count = wpPhotos.length;
    if (!count || !await ask(ta("wp.applyConfirm", { count }), ta("wp.apply"))) return;
    wpBusy = "upload"; render();
    const step = text => { const el = document.getElementById("wp-step"); if (el) el.textContent = text; };
    try {
      for (let i = 0; i < count; i++) {
        step(ta("wp.uploading", { n: i + 1, count }));
        const blob = await shrink(wpPhotos[i].file);
        await upload(`/wallpaper/photos/${i}`, blob, blob.type || "image/jpeg");
      }
      wpBusy = "apply"; step(ta("wp.applying"));
      wp = await api("/wallpaper/compose", "POST", { slots: wpPhotos.map((_, i) => ({ photo: i, crop: { x: 0, y: 0, w: 1, h: 1 } })) });
      clearPhotos(); toast(ta("wp.applied", { count }), "ok");
    } catch (e) { toast(wpError(e), "error"); }
    finally { wpBusy = null; render(); }
  }

  // ── Staff card (also the admin quick list's source of truth) ─────────────
  function status(d) { return !d.isConnected ? "offline" : d.hasError ? "fault" : d.motionState.toLowerCase(); }
  function name(d) { return [d.savedName, d.name].find(n => n?.trim() && !new RegExp(`^(Device|장치|设备)\\s+0*${d.id}$`, "i").test(n)) || t("device.defaultName", { id: d.id }); }
  function card(d) {
    const st = status(d), action = d.motionState === "Playing" ? "pause" : "play";
    return `<section class="card dev ${st === "playing" ? "active" : st}"><i class="stripe"></i><div class="head"><div class="tx"><div class="nm"><span>${esc(name(d))}</span>${idChip(d)}</div><div class="st">${statusTag(st, "pill")}</div></div></div><div class="times"><span>${duration(d.motionCurrentTimeMs)}</span><span>${duration(d.motionTotalTimeMs)}</span></div><div class="prog"><i data-progress="${d.id}"></i></div><div class="facts">${powerBadge(d)}${pingBadges(d)}</div><div class="row gap2">${b("motion:" + d.id + ":" + action, t("device." + action), "md main", `data-device="${d.id}"`, action)}${b("motion:" + d.id + ":stop", t("device.stop"), "md outline", `data-device="${d.id}"`, "stop")}</div>${b("files:" + d.id, t("motions.title"), "rowlink", "", "list", "chevron-right")}</section>`;
  }
  /** `more` is ready-made, already escaped HTML shown under the text. */
  function modal(title, body, confirm, more = "") {
    dialog.innerHTML = `<h2>${esc(title)}</h2><p>${esc(body)}</p>${more}<div class="row gap2">${b("close", t("pc.close"))}${confirm ? b("confirm-stop", t("stopAll.confirmAll"), "danger") : ""}</div>`;
    dialog.showModal();
  }
  async function showPeers() {
    if (!session) { modal(t("pc.title"), t("pc.loginNeeded")); return; }
    try { peers = (await api("/peers")).peers || []; } catch { peers = []; }
    const current = `<p class="note info">${esc(info.mdnsHost || info.host)} · ${t("pc.current")}</p>`;
    // `online` means the PC passed the identity probe. Until then only the address is shown. The probe does not check the announced host name, so the label is built from the PC number.
    const rows = peers.map(peer => `<button class="btn wide ${peer.online ? "outline" : ""}" data-action="peer:${esc(peer.ip)}:${peer.port}" ${peer.online ? "" : "disabled"}>${esc(peer.online ? `acc-${String(peer.pc).padStart(2, "0")}.local` : `${peer.ip}:${peer.port}`)} · ${peer.online ? t("pc.loginNeeded", { port: peer.port }) : t("pc.offline")}</button>`).join("");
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
    const data = await api("/state"); state = data.state; seq = data.seq; start = data.serverStartId; page = "dashboard"; unlocked = 0; warned = false;
    adminTab = "dashboard"; view = null; hours = draft = ovr = sessions = store = audit = compareResults = testReport = null; dirty = false; range = null;
    fdev = ftree = editor = mlist = mfile = transfer = other = wp = null; mname = ""; fopen.clear(); clearPhotos();
    history.replaceState(null, "", isAdmin() ? "/a/dashboard" : "/s"); render(); connect();
    if (isAdmin()) loadDashboard().then(render, () => {});
  }
  function end(message) {
    session = null; live = false; unlocked = 0; clearTimeout(reconnect); if (socket) { socket.onclose = null; socket.close(); socket = null; }
    page = "landing"; view = null; if (dialog.open) dialog.close(); history.replaceState(null, "", "/"); render(); if (message) toast(message);
  }
  function actorText(actor) { return actor.kind === "pc" ? t("actor.pc") : t("actor." + actor.role, { label: actor.label, ga: "이" }); }
  function onEvent(m) {
    const mine = m.actor.sessionId === session.sessionId, actor = actorText(m.actor), p = m.payload || {};
    if (m.kind === "superseded" && p.loserSessionId === session.sessionId) toast(t("toast.super." + p.action, { actor, id: p.deviceId, state: t("device.status." + status(state.devices.find(d => d.id === p.deviceId) || { motionState: "Idle" })) }));
    else if (!mine && (m.kind === "stopAll" || (m.kind === "command" && p.ok))) toast(t(m.kind === "stopAll" ? "toast.stopAll" : "toast.cmd." + p.action, { actor, id: p.deviceId }));
    if (!isAdmin()) return;
    if (m.kind === "admin") {
      if (!mine && p.ok) toast(ta("toast.admin", { actor, action: ta("action." + p.action, { id: p.deviceId ?? "" }) }));
      if (/^(override|schedule)/.test(p.action) && !mine) api("/schedule/overrides").then(o => { ovr = o; liveRender(); }, () => {});
      if (p.action === "sessionEnd" && sessions) api("/sessions").then(s => { sessions = s.sessions; liveRender(); }, () => {});
      if (p.action === "fileSave" && !mine && editor && fdev === p.deviceId) toast(ta("files.changedElsewhere"), "warn");
    }
    if (m.kind === "progress") {
      progress[p.kind] = p;
      const text = p.kind === "scan" ? ta("devices.scanning", p) : ta("hours.sending", p);
      const el = document.getElementById(p.kind === "scan" ? "scan-progress" : "send-progress"); if (el) el.textContent = text;
      const bar = document.getElementById("scan-bar"); if (bar && p.kind === "scan") bar.style.width = Math.round(p.done / Math.max(1, p.total) * 100) + "%";
    }
    if (m.kind === "scan") {
      delete progress.scan;
      if (scanning || mine) { scanning = false; toast(!p.ok ? ta("devices.scanFailed") : p.cancelled ? ta("devices.scanCancelled") : ta("devices.scanDone", { count: p.found }), p.ok ? "ok" : "error"); }
      liveRender();
    }
    if (m.kind === "statusChanged" && String(p.topic).startsWith("date-override")) api("/schedule/overrides").then(o => { ovr = o; if (!view && adminTab === "dashboard") liveRender(); }, () => {});
    if (m.kind === "statusChanged" && p.topic === "wallpaper://applied" && !wpBusy) api("/wallpaper").then(w => { wp = w; if (!view && adminTab === "wallpaper") render(); else if (!view && adminTab === "dashboard") liveRender(); }, () => {});
    if (m.kind === "transfer") {
      if (transfer && transfer.deviceId === p.deviceId && transfer.path === p.path) { transfer.stage = "device"; transfer.done = p.done; if (p.total) transfer.total = p.total; showTransfer(); }
      else { other = { ...p, at: Date.now() }; }
    }
    if (m.kind === "transferDone") {
      other = null;
      if (transfer && transfer.deviceId === p.deviceId && transfer.path === p.path) {
        const sent = transfer, kept = p.outcome === "pushPartialKept";
        transfer = null;
        if (p.outcome === "pushNeedsChoice" && p.choice) { render(); askMotionStart(sent, p.choice); return; }
        if (!kept) { mfile = null; mname = ""; }
        toast(p.ok ? ta("motion.done", { path: p.path }) : kept ? ta("motion.kept") : p.cancelled ? ta("motion.cancelled") : ta("motion.failed", { code: p.outcome || "" }), p.ok ? "ok" : "error");
        if (adminTab === "files" && fdev === p.deviceId) loadMotions().then(() => { if (!editor && !view) render(); });
      }
    }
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
      if (m.t === "event") onEvent(m);
      if (page === "dashboard" && (m.t === "snapshot" || m.t === "delta" || !wasLive)) liveRender();
    };
    socket.onclose = event => {
      live = false; unlocked = 0;
      if ([4401,4403,4404,1000].includes(event.code)) { end(t(event.code === 4403 ? "session.passwordChanged" : event.code === 4404 ? "session.endedByPc" : "session.expired")); return; }
      if (page === "dashboard") liveRender();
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
    const left = Date.parse(session.expiresAt) - now();
    if (left <= 0) { end(t("session.expired")); return; }
    if (isAdmin() && left <= 120000 && !warned) { warned = true; toast(t("session.warn2min"), "warn"); }
    const chip = document.getElementById("session-chip");
    chip.textContent = t("session.chip", { role: t("role." + session.role + ".short"), remaining: duration(left) }) + (isAdmin() && left <= 120000 ? " · " + ta("session.warnChip") : "");
    chip.classList.toggle("warn", isAdmin() && left <= 120000);
    refreshTop();
    const on = Date.now() < unlocked && live;
    const lockTitle = document.getElementById("lock-title"), lockDesc = document.getElementById("lock-desc"), unlockButton = document.getElementById("unlock");
    if (lockTitle) lockTitle.textContent = t(on ? "unlock.on" : "unlock.off");
    if (lockDesc) lockDesc.textContent = t(on ? "unlock.onDesc" : "unlock.offDesc", { seconds: Math.ceil((unlocked - Date.now()) / 1000) });
    if (unlockButton) { unlockButton.setAttribute("aria-checked", String(on)); unlockButton.closest(".unlock").classList.toggle("on", on); }
    root.querySelectorAll("[data-device]").forEach(el => { const d = state.devices.find(d => d.id === Number(el.dataset.device)); el.disabled = !on || !state.connection.connected || !d?.isConnected || pending.has(d.id); el.setAttribute("aria-disabled", String(el.disabled)); });
    root.querySelectorAll("[data-live]").forEach(el => { el.disabled = !live || !state.connection.connected || (view && pending.has(view.id)); });
    if (view?.kind === "device" && view.tab === "power") {
      const until = relayUntil[view.id] || 0, open = Date.now() < until, relay = document.getElementById("relay"), desc = document.getElementById("relay-desc");
      if (relay) { relay.setAttribute("aria-checked", String(open)); relay.closest(".lockrow").classList.toggle("on", open); }
      if (desc) desc.textContent = open ? ta("power.relayOn", { seconds: Math.ceil((until - Date.now()) / 1000) }) : ta("power.relayOff");
      const d = state.devices.find(x => x.id === view.id);
      root.querySelectorAll("[data-hold]").forEach(el => { const which = el.dataset.hold.split(":")[1]; if (el !== hold?.el) { el.disabled = !open || !live || !d?.isConnected || (which === "on" ? d.powerStatus === "ON" : d.powerStatus === "OFF"); el.classList.toggle("locked", !open); } });
    }
    if (live && Date.now() - heard > 30000) { live = false; unlocked = 0; socket.close(); render(); }
  }
  async function command(path, body) {
    return api(path, "POST", { cmdId: `${Date.now()}-${++serial}-${Math.random().toString(36).slice(2)}`, ...body });
  }

  // ── Power press-and-hold (1.5 s, like the PC's slide-to-unlock) ──────────
  const HOLD_MS = 1500;
  function startHold(el) {
    if (hold || el.disabled) return;
    const [id, which] = el.dataset.hold.split(":");
    hold = { el, id: Number(id), on: which === "on", started: Date.now(), fired: false };
    el.classList.add("holding");
    hold.timer = setTimeout(() => firePower(hold), HOLD_MS);
  }
  function cancelHold() {
    if (!hold) return;
    clearTimeout(hold.timer); hold.el.classList.remove("holding");
    if (!hold.fired) toast(ta("power.released"));
    hold = null;
  }
  async function firePower(h) {
    h.fired = true; h.el.classList.remove("holding"); navigator.vibrate?.(50);
    const heldMs = Date.now() - h.started, d = state.devices.find(x => x.id === h.id);
    hold = null; pending.add(h.id);
    try {
      const result = await command(`/devices/${h.id}/power`, { on: h.on, hold: true, heldMs });
      const o = result.outcome; relayUntil[h.id] = Date.now() + (o.relay?.secondsRemaining || 0) * 1000;
      if (o.device) { const i = state.devices.findIndex(x => x.id === h.id); if (i >= 0) state.devices[i] = o.device; }
      toast(ta("power.done", { name: d ? name(d) : h.id, state: h.on ? "ON" : "OFF" }), "ok");
    } catch (e) { if (e.relay) relayUntil[h.id] = Date.now() + e.relay.secondsRemaining * 1000; toast(errText(e), "error"); }
    finally { pending.delete(h.id); render(); }
  }
  root.addEventListener("pointerdown", e => { const el = e.target.closest("[data-hold]"); if (el) { e.preventDefault(); startHold(el); } });
  ["pointerup", "pointercancel"].forEach(type => root.addEventListener(type, () => { if (hold) cancelHold(); }));
  root.addEventListener("pointerout", e => { if (hold && e.target.closest("[data-hold]") === hold.el && !hold.el.contains(e.relatedTarget)) cancelHold(); });
  root.addEventListener("contextmenu", e => { if (e.target.closest("[data-hold]")) e.preventDefault(); });
  root.addEventListener("keydown", e => { const el = e.target.closest?.("[data-hold]"); if (el && (e.key === " " || e.key === "Enter") && !e.repeat) { e.preventDefault(); startHold(el); } });
  root.addEventListener("keyup", e => { if (hold && (e.key === " " || e.key === "Enter")) cancelHold(); });

  // ── Field edits (no re-render while typing) ──────────────────────────────
  root.addEventListener("input", e => {
    const el = e.target;
    if (el.id === "seek") { const label = document.getElementById("seek-label"); if (label) label.textContent = duration(Number(el.value) * 1000); paintSeek(el); }
    if (el.id === "editor" && editor) editor.draft = el.value;
    if (el.id === "mname") mname = el.value;
    const h = el.dataset?.h; if (!h || !draft) return;
    const [field, index] = h.split(":"), row = draft[Number(index)];
    if (field === "closed") row.closed = el.checked; else row[field] = el.value;
    dirty = true;
  });
  root.addEventListener("change", async e => {
    const el = e.target;
    if (el.dataset?.h) render();
    if (el.id === "mfile") { mfile = el.files?.[0] || null; if (mfile) mname = mfile.name; render(); }
    if (el.id === "wpfile") { addPhotos(el.files || []); }
    if (el.id === "wpfit") {
      wpBusy = "fit";
      try { wp = await api("/wallpaper/fit", "POST", { fit: el.value }); toast(ta("wp.fitDone", { fit: ta("wp.fit." + el.value) }), "ok"); } catch (err) { toast(wpError(err), "error"); } finally { wpBusy = null; render(); }
    }
  });

  async function openTab(tab) {
    adminTab = tab; view = null; compareResults = null; history.replaceState(null, "", "/a/" + tab); render(); window.scrollTo(0, 0);
    try {
      if (tab === "schedule") await loadSchedule(false);
      if (tab === "settings") await loadSettings();
      if (tab === "dashboard") await loadDashboard();
      if (tab === "files" && fdev != null && !editor) await (fview === "tree" ? loadTree() : loadMotions());
      if (tab === "wallpaper") await loadWallpaper();
    } catch (e) { toast(errText(e), "error"); }
    if (adminTab === tab && !view) render();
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
      if (action === "ask-yes" || action === "ask-no" || action === "ask-over") { const resolve = confirmResolve; confirmResolve = null; dialog.close(); resolve?.(action === "ask-over" ? "over" : action === "ask-yes"); }
      if (action === "unlock") { unlocked = Date.now() < unlocked ? 0 : Date.now() + 60000; tick(); }
      if (action === "stop") modal(t("stopAll.confirmTitle"), t("stopAll.confirmBody", { count: state.devices.length }), true);
      if (action === "confirm-stop" && live && !busy) {
        dialog.close(); busy = true; render();
        try { const result = await command("/stop-all"); toast(t(result.outcome.failed.length ? "stopAll.resultFail" : "stopAll.result", { succeeded: result.outcome.succeeded.length, failed: result.outcome.failed.length, ids: result.outcome.failed.join(", ") })); } finally { busy = false; render(); }
      }
      if (action === "motion" && live && Date.now() < unlocked) {
        const id = Number(value); pending.add(id); unlocked = Date.now() + 60000; tick();
        try { const result = await command(`/devices/${id}/motion`, { action: motion }); if (result.outcome.device) { const i = state.devices.findIndex(d => d.id === id); state.devices[i] = result.outcome.device; } } finally { pending.delete(id); render(); }
      }
      if (action === "files") { const result = await api(`/devices/${value}/motions`); modal(t("motions.title"), t("motions.readOnly"), false, result.files.length ? `<ul class="flist">${result.files.map(f => `<li><span class="fn">${esc(f.name)}</span><span class="sz">${esc(size(f.size))}</span></li>`).join("")}</ul>` : `<p>${esc(t("motions.empty"))}</p>`); }
      if (action === "logout" || action === "switch") { await api("/auth/session", "DELETE"); end(); }
      // Admin navigation.
      if (action === "tab") await openTab(value);
      if (action === "view") { view = { kind: value }; render(); window.scrollTo(0, 0); }
      if (action === "device") { view = { kind: "device", id: Number(value), tab: "play" }; history.replaceState(null, "", "/a/devices/" + value); render(); window.scrollTo(0, 0); try { relayUntil[Number(value)] = Date.now() + (await api("/devices/" + value)).relay.secondsRemaining * 1000; } catch { /* the card still works */ } }
      if (action === "back-view") { view = null; history.replaceState(null, "", "/a/" + adminTab); render(); }
      if (action === "dtab") { view.tab = value; render(); }
      // Device detail: no 60 s lock here, as on the PC's device page.
      if ((action === "dmotion" || action === "dseek") && live) {
        const id = Number(value), seconds = action === "dseek" ? Number(document.getElementById("seek")?.value || 0) : undefined;
        pending.add(id); tick();
        try { const result = await command(`/devices/${id}/motion`, { action: action === "dseek" ? "seek" : motion, ...(seconds !== undefined ? { seconds } : {}) }); if (result.outcome.device) { const i = state.devices.findIndex(d => d.id === id); state.devices[i] = result.outcome.device; } }
        finally { pending.delete(id); render(); }
      }
      if (action === "relay") {
        const id = Number(value), open = Date.now() < (relayUntil[id] || 0);
        const result = await api(`/devices/${id}/relay`, "POST", { unlock: !open });
        relayUntil[id] = Date.now() + result.relay.secondsRemaining * 1000; render();
      }
      if (action === "inspect") {
        inspecting = true; render();
        try { inspected[Number(value)] = await api(`/devices/${value}/inspect`); } finally { inspecting = false; render(); }
      }
      if (action === "scan-start") {
        const from = Number(document.getElementById("scan-from").value), to = Number(document.getElementById("scan-to").value);
        if (![from, to].every(n => Number.isInteger(n) && n >= 1 && n <= 254)) { toast(ta("devices.scanRange"), "error"); return; }
        try { await api("/devices/scan", "POST", { startId: Math.min(from, to), endId: Math.max(from, to) }); scanning = true; progress.scan = { done: 0, total: Math.abs(to - from) + 1 }; }
        catch (e) { toast(e.error === "busy" ? ta("devices.scanBusy") : errText(e), "error"); }
        render();
      }
      if (action === "scan-cancel") await api("/devices/scan/cancel", "POST", {});
      // Schedule.
      if (action === "hours-reload") { await loadSchedule(true); render(); }
      if (action === "hours-save") {
        if (draft.some(rowBad)) { toast(ta("hours.badRow"), "error"); return; }
        if (!await ask(ta("hours.saveConfirm"))) return;
        const result = await api("/schedule", "PUT", { days: draftDays() });
        if (result.success) { hours = result; draft = draftFrom(result); dirty = false; toast(ta("hours.saved"), "ok"); } else toast(ta("hours.saveFailed") + (result.message ? " " + result.message : ""), "error");
        render();
      }
      if (action === "hours-compare") {
        if (draft.some(rowBad)) { toast(ta("hours.badRow"), "error"); return; }
        const r = readRange(); if (!r) return;
        compareResults = (await api("/schedule/compare", "POST", { days: draftDays(), startId: r.from, endId: r.to })).results; render();
      }
      if (action === "hours-send") {
        if (draft.some(rowBad)) { toast(ta("hours.badRow"), "error"); return; }
        const r = readRange(); if (!r) return;
        if (!await ask(ta("hours.sendConfirm", { from: r.from, to: r.to }))) return;
        await sendHours(null);
      }
      if (action === "conflict-send") { const choice = dialog.querySelector('input[name="conflict"]:checked')?.value || "keepOverrides"; dialog.close(); await sendHours(choice); }
      if (action === "ovr-add") overrideForm(null);
      if (action === "ovr-edit") overrideForm((ovr?.overrides || []).find(o => o.id === value));
      if (action === "ovr-toggle") {
        const o = (ovr?.overrides || []).find(x => x.id === value); if (!o) return;
        const result = await api(`/schedule/overrides/${encodeURIComponent(value)}/enabled`, "POST", { enabled: !o.enabled });
        if (result.error) toast(overrideError(result.error), "error");
        ovr = await api("/schedule/overrides"); render();
      }
      if (action === "ovr-delete") {
        const o = (ovr?.overrides || []).find(x => x.id === value); if (!o || !await ask(ta("ovr.deleteConfirm", { title: o.title }), ta("ovr.delete"), true)) return;
        const result = await api(`/schedule/overrides/${encodeURIComponent(value)}`, "DELETE");
        toast(result.error ? overrideError(result.error) : ta("ovr.deleted"), result.error ? "error" : "ok");
        ovr = await api("/schedule/overrides"); render();
      }
      if (action === "ovr-reconcile") { await api("/schedule/overrides/reconcile", "POST", {}); toast(ta("ovr.reconciled"), "ok"); }
      // Settings.
      if (action === "end-session") {
        const s = (sessions || []).find(x => x.id === value);
        if (!await ask(ta("set.endConfirm", { role: t("role." + motion + ".short"), label: s?.label || "" }), ta("set.end"), true)) return;
        await api("/sessions/" + encodeURIComponent(value), "DELETE"); toast(ta("set.ended"), "ok"); await loadSettings(); render();
      }
      if (action === "store-test") { testing = true; render(); try { testReport = (await api("/store/test", "POST", {})).report; } finally { testing = false; render(); } }
      if (action === "reconnect" || action === "disconnect") {
        if (!await ask(ta(action === "reconnect" ? "set.reconnectConfirm" : "set.disconnectConfirm"), ta("set." + action), action === "disconnect")) return;
        try { const result = await api("/connection/" + action, "POST", {}); state.connection = result.connection; toast(ta(action === "reconnect" ? "set.reconnected" : "set.disconnected"), "ok"); }
        catch (e) { toast(ta("set.receiverFailed") + " " + errText(e), "error"); }
        if (adminTab === "settings") await loadSettings();
        render();
      }
      if (action === "audit-load") { audit = (await api("/audit")).entries; render(); }
      // Files.
      if (action === "fdev") { fdev = Number(value); fview = "tree"; ftree = mlist = editor = null; fopen.clear(); render(); await loadTree(); render(); }
      if (action === "fdev-back") { if (editor && editor.draft !== editor.original && !await ask(ta("files.discard"))) return; fdev = ftree = mlist = editor = null; render(); }
      if (action === "fview") { fview = value; render(); await (value === "tree" ? loadTree() : loadMotions()); render(); }
      if (action === "ftree-reload") { await loadTree(); render(); }
      if (action === "mreload") { await loadMotions(); render(); }
      if (action === "fdir") { const e = ftree?.[Number(value)]; if (e) { if (fopen.has(e.path)) fopen.delete(e.path); else fopen.add(e.path); render(); } }
      if (action === "fopen") {
        const e = ftree?.[Number(value)]; if (!e) return;
        if (e.path.startsWith("Motion/")) { toast(ta("files.motionHint")); fview = "motions"; render(); await loadMotions(); render(); return; }
        await openFile(e.path); render(); window.scrollTo(0, 0);
      }
      if (action === "fclose") { if (editor.draft !== editor.original && !await ask(ta("files.discard"))) return; editor = null; render(); }
      if (action === "freread") { if (editor.draft !== editor.original && !await ask(ta("files.discard"))) return; await openFile(editor.path); render(); }
      if (action === "fsave" && live) await saveFile();
      if (action === "mupload" && live) await sendMotion();
      if (action === "mcancel") { const r = await api(`/devices/${fdev}/motions/cancel`, "POST", {}); if (!r.cancelled) toast(ta("motion.nothing")); }
      // Wallpaper.
      if (action === "wp-up" || action === "wp-down") { const i = Number(value), j = action === "wp-up" ? i - 1 : i + 1; if (wpPhotos[j]) { [wpPhotos[i], wpPhotos[j]] = [wpPhotos[j], wpPhotos[i]]; render(); } }
      if (action === "wp-del") { const [p] = wpPhotos.splice(Number(value), 1); if (p) URL.revokeObjectURL(p.url); render(); }
      if (action === "wp-apply") await applyWallpaper();
      if (action === "wp-restore") {
        if (!await ask(ta("wp.restoreConfirm"), ta("wp.restore"), true)) return;
        wpBusy = "restore"; render();
        try { wp = await api("/wallpaper/restore", "POST", {}); toast(ta("wp.restored"), "ok"); } catch (e) { toast(wpError(e), "error"); } finally { wpBusy = null; render(); }
      }
    } catch (e) { toast(errText(e), "error"); }
  }
  root.addEventListener("click", click); dialog.addEventListener("click", click);
  dialog.addEventListener("close", () => { if (confirmResolve) { confirmResolve(false); confirmResolve = null; } });
  setInterval(tick, 1000);
  async function boot() {
    try { info = await api("/info"); try { session = info.signedIn ? await api("/auth/session") : null; } catch { session = null; } if (session) await dashboard(); else { render(); const r = new URLSearchParams(location.search).get("role"); if (["staff", "admin"].includes(r) && info.roles[r].set) { role = r; pin = info.roles[r].kind === "pin"; page = "login"; render(); } const from = new URLSearchParams(location.search).get("from"); if (from) toast(t("pc.arrived", { host: from })); } }
    catch { root.innerHTML = `<main class="notice-screen"><p>${t("error.network")}</p>${b("reload", t("common.retry"))}</main>`; root.querySelector("button").onclick = boot; }
  }
  boot();
})();
