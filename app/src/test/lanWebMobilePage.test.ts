import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";

/**
 * The LAN web page a phone gets from the PC (`acc-lan-web/mobile/`, compiled into the app). Routes and permissions
 * are covered in Rust; here are its words: every key the page asks for exists in ko/en/zh, the three languages
 * agree, Korean stays 합니다체, and the script carries no hard-coded Korean or outside URLs.
 */
const DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../src-tauri/crates/acc-lan-web/mobile");
const read = (file: string) => readFileSync(path.join(DIR, file), "utf-8");

type Table = Record<string, string>;
const STRINGS = (() => {
  const window: { ACC_STRINGS?: Record<"ko" | "en" | "zh", Table> } = {};
  new Function("window", read("strings.js"))(window);
  return window.ACC_STRINGS!;
})();
const APP = read("app.js");
// `{{ga}}` is a Korean subject particle (이/가) only Korean needs.
const vars = (text: string) => [...text.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]).filter((v) => v !== "ga").sort();
// English alone needs a singular form (`_one`) for counts.
const base = (key: string) => key.replace(/_one$/, "");

describe("LAN web mobile strings", () => {
  it("has the same keys and placeholders in ko, en and zh", () => {
    const ko = Object.keys(STRINGS.ko).sort();
    for (const lang of ["en", "zh"] as const) {
      const keys = Object.keys(STRINGS[lang]).filter((k) => lang === "zh" || !k.endsWith("_one")).sort();
      expect(keys, lang).toEqual(ko);
      for (const key of keys) expect(vars(STRINGS[lang][key]), `${lang} ${key}`).toEqual(vars(STRINGS.ko[key]));
    }
    for (const key of Object.keys(STRINGS.en).filter((k) => k.endsWith("_one"))) expect(STRINGS.ko).toHaveProperty(base(key));
  });

  it("covers every admin key the page asks for", () => {
    const asked = [...APP.matchAll(/\bta\("([\w.]+)"/g)].map((m) => "web.admin." + m[1]);
    const plain = [...APP.matchAll(/\bt\("([\w.]+)"/g)].map((m) => "web." + m[1]);
    // A key ending in "." is the literal head of a built key (`"nav." + tab`); only whole keys are checked.
    const missing = [...new Set([...asked, ...plain])].filter((key) => !key.endsWith(".") && !(key in STRINGS.ko));
    expect(missing).toEqual([]);
    expect(asked.length).toBeGreaterThan(100);
  });

  it("keeps Korean in 합니다체", () => {
    const casual = /(해요|세요|돼요|예요|이에요|어요|아요)(?=[\s.!?,)]|$)/;
    expect(Object.entries(STRINGS.ko).filter(([, text]) => casual.test(text))).toEqual([]);
    // Same rule as ko.json (ko-speech-level.test.ts): any syllable + 요/죠 at a sentence end is 해요체
    // (catches irregular forms such as 멈춰요 / 달라요), except nouns like 필요 / 중요.
    const end = String.raw`(?=$|[\s.,!?)\]"'”’:;…])`;
    const informal = new RegExp(String.raw`([가-힣][요죠])${end}`, "gu");
    const nouns = new Set(["필요", "중요", "소요", "주요", "개요", "수요", "강요", "동요"]);
    const offenders = Object.entries(STRINGS.ko).filter(([, text]) =>
      [...text.matchAll(informal)].some((m) => !nouns.has(m[1])),
    );
    expect(offenders).toEqual([]);
    // Not vacuous: the page really speaks 합니다체.
    const formal = new RegExp(String.raw`(습니다|습니까|십시오|니다|니까)${end}`, "u");
    expect(Object.values(STRINGS.ko).filter((text) => formal.test(text)).length).toBeGreaterThan(100);
  });

  it("has no hard-coded Korean or outside URLs in the script", () => {
    const code = APP.split("\n")
      .filter((line) => !/^(\/\/|\/\*|\*)/.test(line.trim()))
      .join("\n")
      // Language names, the 이/가 particle and the default device name pattern are the only Hangul allowed.
      .replace(/"한국어"/g, "")
      .replace(/ga: "이"/g, "")
      .replace(/장치\|/g, "");
    expect(code.match(/[\uac00-\ud7a3]+/g) ?? []).toEqual([]);
    // Only built LAN addresses (`http://${ip}`) and the 192.168.x placeholder of the IP field.
    for (const file of ["app.js", "app.css", "index.html", "strings.js"]) {
      expect(read(file).match(/https?:\/\/(?!\$\{|192\.168\.)[\w.-]+/g) ?? [], file).toEqual([]);
    }
  });
});

describe("LAN web mobile PC switcher", () => {
  it("names a PC by IP:port until the server reports it verified", async () => {
    document.body.innerHTML = '<div id="root"></div><div id="toasts"></div><dialog id="dialog"></dialog>';
    const dialog = document.getElementById("dialog") as HTMLDialogElement;
    dialog.showModal = () => {}; // jsdom has no modal dialogs.
    const peers = [
      // The probe does not check the announced host, so it must not become the label.
      { pc: 2, host: "store-login.local", ip: "192.168.0.12", port: 80, online: true },
      { pc: 3, host: "acc-03.local", ip: "192.168.0.66", port: 8080, online: false },
    ];
    const replies: Record<string, unknown> = {
      "/api/info": { signedIn: true, host: "acc-01.local" },
      "/api/auth/session": { role: "staff", expiresAt: "2999-01-01T00:00:00Z" },
      "/api/state": { state: { connection: {}, devices: [] }, seq: 0, serverStartId: "s" },
      "/api/peers": { peers },
    };
    const location = { href: "", host: "acc-01.local", search: "" };
    const globals = {
      window: { ACC_STRINGS: STRINGS },
      location,
      fetch: async (url: string) => ({ ok: true, status: 200, json: async () => replies[url] }),
      matchMedia: () => ({ matches: false, addEventListener: () => {} }),
      WebSocket: class {},
      setInterval: () => 0,
    };
    new Function(...Object.keys(globals), APP)(...Object.values(globals));

    const pill = await vi.waitFor(() => {
      expect(document.querySelector("#devices")).not.toBeNull();
      return document.querySelector<HTMLButtonElement>('[data-action="pc"]')!;
    });
    pill.click();
    const rows = await vi.waitFor(() => {
      const found = [...dialog.querySelectorAll<HTMLButtonElement>('[data-action^="peer:"]')];
      expect(found).toHaveLength(2);
      return found;
    });

    expect(rows[0].textContent).toContain("acc-02.local");
    expect(rows[0].textContent).not.toContain("store-login");
    expect(rows[1].textContent).toContain("192.168.0.66:8080");
    expect(rows[1].textContent).not.toContain("acc-03.local");
    expect(rows[1].disabled).toBe(true);
    rows[0].click();
    expect(location.href).toBe("http://192.168.0.12:80/?from=acc-01.local&role=staff");
  });
});

describe("LAN web mobile device card", () => {
  it("badges a silent device and shows the success rate, rounded down", async () => {
    document.body.innerHTML = '<div id="root"></div><div id="toasts"></div><dialog id="dialog"></dialog>';
    const device = (id: number, over: object) => ({
      id,
      name: `Device ${id}`,
      isConnected: true,
      motionState: "Stopped",
      powerStatus: "OFF",
      motionCurrentTimeMs: 0,
      motionTotalTimeMs: 0,
      motionProgress: 0,
      consecutivePingMisses: 0,
      pingMissThreshold: 3,
      pingOk: 0,
      pingTotal: 0,
      ...over,
    });
    const devices = [
      device(1, { isConnected: false, consecutivePingMisses: 3, pingOk: 9999, pingTotal: 10000 }),
      device(2, { consecutivePingMisses: 2, pingOk: 5, pingTotal: 5 }),
      device(3, {}),
    ];
    const replies: Record<string, unknown> = {
      "/api/info": { signedIn: true, host: "acc-01.local" },
      "/api/auth/session": { role: "staff", expiresAt: "2999-01-01T00:00:00Z" },
      "/api/state": { state: { connection: {}, devices }, seq: 0, serverStartId: "s" },
    };
    const globals = {
      window: { ACC_STRINGS: STRINGS },
      location: { href: "", host: "acc-01.local", search: "" },
      fetch: async (url: string) => ({ ok: true, status: 200, json: async () => replies[url] }),
      matchMedia: () => ({ matches: false, addEventListener: () => {} }),
      WebSocket: class {},
      setInterval: () => 0,
    };
    new Function(...Object.keys(globals), APP)(...Object.values(globals));

    const cards = await vi.waitFor(() => {
      const found = [...document.querySelectorAll<HTMLElement>("#devices .card.dev")];
      expect(found).toHaveLength(3);
      return found;
    });

    expect(cards[0].querySelector(".pw.miss")?.textContent).toMatch(/3회 무응답|3 missed|3次无响应/);
    expect(cards[0].textContent).toContain("PING 99.9%");
    expect(cards[1].querySelector(".pw.miss")).toBeNull();
    expect(cards[1].textContent).toContain("PING 100%");
    expect(cards[2].textContent).not.toContain("PING");
  });
});

describe("LAN web mobile layout contracts", () => {
  it("draws icons as inline SVG: no glyph icons and no style attributes (CSP style-src 'self')", () => {
    expect(APP.match(/[♙◇▦▤▱▨⚙◎❚▶■▾▸✕]/g) ?? []).toEqual([]);
    expect(APP).not.toContain('style="');
    const table = APP.slice(APP.indexOf("const ICONS = {"), APP.indexOf("const ic = "));
    const defined = new Set([...table.matchAll(/"?([a-z][a-z-]*)"?: '</g)].map((m) => m[1]));
    const used = [...APP.matchAll(/\bic\("([a-z-]+)"/g)].map((m) => m[1]);
    expect(used.length).toBeGreaterThan(10);
    expect(used.filter((name) => !defined.has(name))).toEqual([]);
  });

  it("keeps stop-all in the header, disabled until the live link opens, and marks named devices with their id", async () => {
    document.body.innerHTML = '<div id="root"></div><div id="toasts"></div><dialog id="dialog"></dialog>';
    const device = (id: number, name: string) => ({
      id,
      name,
      isConnected: true,
      motionState: "Stopped",
      powerStatus: "ON",
      motionCurrentTimeMs: 0,
      motionTotalTimeMs: 0,
      motionProgress: 0,
      consecutivePingMisses: 0,
      pingMissThreshold: 3,
      pingOk: 0,
      pingTotal: 0,
    });
    const replies: Record<string, unknown> = {
      "/api/info": { signedIn: true, host: "acc-01" },
      "/api/auth/session": { role: "admin", expiresAt: "2999-01-01T00:00:00Z" },
      "/api/state": {
        state: { connection: { connected: true }, devices: [device(1, "horse_01_up"), device(2, "Device 2")] },
        seq: 0,
        serverStartId: "s",
      },
    };
    const globals = {
      window: { ACC_STRINGS: STRINGS },
      location: { href: "", host: "acc-01", search: "" },
      fetch: async (url: string) => ({ ok: true, status: 200, json: async () => replies[url] ?? {} }),
      matchMedia: () => ({ matches: false, addEventListener: () => {} }),
      WebSocket: class {},
      setInterval: () => 0,
    };
    new Function(...Object.keys(globals), APP)(...Object.values(globals));

    const rows = await vi.waitFor(() => {
      const found = [...document.querySelectorAll<HTMLElement>(".qrow")];
      expect(found).toHaveLength(2);
      return found;
    });
    expect(document.querySelector<HTMLButtonElement>(".top #stop")?.disabled).toBe(true);
    expect(document.querySelector('.top [data-action="pc"]')?.textContent).toContain("acc-01");
    expect(rows[0].querySelector(".id")?.textContent).toBe("ID 1");
    expect(rows[1].querySelector(".id")).toBeNull();
    expect(document.querySelectorAll("svg.ic:empty")).toHaveLength(0);
  });
});

describe("LAN web mobile inspection", () => {
  const inspectWith = async (version: object) => {
    document.body.innerHTML = '<div id="root"></div><div id="toasts"></div><dialog id="dialog"></dialog>';
    const device = {
      id: 1,
      name: "horse_01_up",
      isConnected: true,
      motionState: "Stopped",
      powerStatus: "ON",
      motionCurrentTimeMs: 0,
      motionTotalTimeMs: 0,
      motionProgress: 0,
      consecutivePingMisses: 0,
      pingMissThreshold: 3,
      pingOk: 0,
      pingTotal: 0,
    };
    const replies: Record<string, unknown> = {
      "/api/info": { signedIn: true, host: "acc-01" },
      "/api/auth/session": { role: "admin", expiresAt: "2999-01-01T00:00:00Z" },
      "/api/state": { state: { connection: { connected: true }, devices: [device] }, seq: 0, serverStartId: "s" },
      "/api/devices/1": { relay: { secondsRemaining: 0 } },
      "/api/devices/1/inspect": { device, pingMs: 12, version, motors: [], motorsError: null },
    };
    const globals = {
      window: { ACC_STRINGS: STRINGS },
      location: { href: "", host: "acc-01", search: "" },
      fetch: async (url: string) => ({ ok: true, status: 200, json: async () => replies[url] ?? {} }),
      matchMedia: () => ({ matches: false, addEventListener: () => {} }),
      WebSocket: class {},
      setInterval: () => 0,
      scrollTo: () => {},
      history: { replaceState: () => {} },
      localStorage: { getItem: () => "ko", setItem: () => {}, removeItem: () => {} },
    };
    Object.assign(globals.window, { scrollTo: () => {} });
    new Function(...Object.keys(globals), APP)(...Object.values(globals));
    const click = async (action: string) =>
      (
        await vi.waitFor(() => {
          const button = document.querySelector<HTMLButtonElement>(`[data-action="${action}"]`);
          expect(button).not.toBeNull();
          return button!;
        })
      ).click();
    await click("device:1");
    await click("dtab:inspect");
    await click("inspect:1");
    return vi.waitFor(() => {
      const rows = [...document.querySelectorAll(".kv .admin-row")];
      expect(rows).toHaveLength(4);
      return Object.fromEntries(
        rows.map((row) => [row.querySelector("span")!.textContent, row.querySelector("b")!.textContent]),
      );
    });
  };

  it("shows firmware version, protocol version and device kind on their own rows", async () => {
    const rows = await inspectWith({ firmwareVersion: "2.0.1.5", protocolVersion: "1.0.0.0", deviceKind: 2, error: null });
    expect(rows["펌웨어 버전"]).toBe("2.0.1.5");
    expect(rows["프로토콜 버전"]).toBe("1.0.0.0");
    expect(rows["장치 종류"]).toBe("VD 가상 장치");
  });

  it("says in Korean that a device does not support the version CMD", async () => {
    const rows = await inspectWith({
      firmwareVersion: null,
      protocolVersion: null,
      deviceKind: null,
      error: "Unsupported CMD 0x07 (GetVersion).",
    });
    expect(rows["펌웨어 버전"]).toBe("지원하지 않는 CMD입니다 (0x07). 장치의 프로토콜 버전을 확인해 주십시오.");
    expect(rows["장치 종류"]).toBe("—");
  });
});

describe("LAN web mobile motion upload", () => {
  const CHOICE = { state: "resumable", heldBytes: 419, totalBytes: 1000, heldTotalBytes: 1000, heldCrc32: 77 };
  type Socket = { onmessage?: (event: { data: string }) => void; send: () => void };

  /** Signs in as admin, picks clip.bin for device 3 and sends it. */
  async function sendClip() {
    document.body.innerHTML = '<div id="root"></div><div id="toasts"></div><dialog id="dialog"></dialog>';
    const dialog = document.getElementById("dialog") as HTMLDialogElement;
    dialog.showModal = () => {}; // jsdom has no modal dialogs.
    dialog.close = () => {
      dialog.innerHTML = "";
    };
    window.scrollTo = () => {};
    const state = {
      connection: { connected: true },
      devices: [{ id: 3, name: "Clip", isConnected: true, motionState: "Stopped", powerStatus: "OFF" }],
    };
    const replies: Record<string, unknown> = {
      "/api/info": { signedIn: true, host: "acc-01.local" },
      "/api/auth/session": { role: "admin", expiresAt: "2999-01-01T00:00:00Z" },
      "/api/state": { state, seq: 0, serverStartId: "s" },
      "/api/devices/3/files": { entries: [] },
      "/api/devices/3/motions": { files: [] },
    };
    const sockets: Socket[] = [];
    const puts: string[] = [];
    const globals = {
      window: { ACC_STRINGS: STRINGS },
      location: { href: "", host: "acc-01.local", search: "" },
      fetch: async (url: string) => ({ ok: true, status: 200, json: async () => replies[url] ?? {} }),
      matchMedia: () => ({ matches: false, addEventListener: () => {} }),
      WebSocket: class {
        constructor() {
          sockets.push(this);
        }
        onmessage = undefined;
        send() {}
        close() {}
      },
      XMLHttpRequest: class {
        upload = {};
        status = 202;
        responseText = "{}";
        onload?: () => void;
        open(_method: string, url: string) {
          puts.push(url);
        }
        setRequestHeader() {}
        send() {
          queueMicrotask(() => this.onload?.());
        }
      },
      setInterval: () => 0,
    };
    new Function(...Object.keys(globals), APP)(...Object.values(globals));

    const press = async (action: string) => {
      const button = await vi.waitFor(() => {
        const found = document.querySelector<HTMLButtonElement>(`[data-action="${action}"]`);
        expect(found, action).not.toBeNull();
        expect(found!.disabled, action).toBe(false);
        return found!;
      });
      button.click();
    };
    const receive = (message: object) => sockets.at(-1)!.onmessage!({ data: JSON.stringify(message) });
    await vi.waitFor(() => expect(sockets).not.toHaveLength(0));
    receive({ t: "snapshot", seq: 1, state });
    await press("tab:files");
    await press("fdev:3");
    await press("fview:motions");
    const input = await vi.waitFor(() => {
      const found = document.querySelector<HTMLInputElement>("#mfile");
      expect(found).not.toBeNull();
      return found!;
    });
    await new Promise((resolve) => setTimeout(resolve)); // The list arrived and the view is final.
    const picker = document.querySelector<HTMLInputElement>("#mfile") ?? input;
    Object.defineProperty(picker, "files", { value: [new File(["x".repeat(1000)], "clip.bin")] });
    picker.dispatchEvent(new Event("change", { bubbles: true }));
    await press("mupload");
    await vi.waitFor(() => expect(puts).toHaveLength(1));
    const done = (payload: object) =>
      receive({ t: "event", seq: 2, kind: "transferDone", actor: { sessionId: 1 }, payload: { deviceId: 3, path: "Motion/clip.bin", ok: false, ...payload } });
    return { dialog, press, puts, done };
  }

  it("asks with the amount the device holds, and resumes only when told to", async () => {
    const { dialog, press, puts, done } = await sendClip();
    expect(puts).toEqual(["/api/devices/3/motions?name=clip.bin"]);

    done({ outcome: "pushNeedsChoice", choice: CHOICE });
    expect(dialog.textContent).toContain("419 / 1,000");
    expect(dialog.textContent).toContain("41%");
    expect(puts).toHaveLength(1);

    await press("ask-yes");
    await vi.waitFor(() => expect(puts).toHaveLength(2));
    expect(puts[1]).toBe("/api/devices/3/motions?name=clip.bin&start=resume");
  });

  it("starts over naming the partial that was shown", async () => {
    const { press, puts, done } = await sendClip();
    done({ outcome: "pushNeedsChoice", choice: CHOICE });
    await press("ask-over");
    await vi.waitFor(() => expect(puts).toHaveLength(2));
    expect(puts[1]).toBe("/api/devices/3/motions?name=clip.bin&start=over&heldTotalBytes=1000&heldCrc32=77");
  });

  it("sends nothing after cancel", async () => {
    const { press, puts, done } = await sendClip();
    done({ outcome: "pushNeedsChoice", choice: { ...CHOICE, state: "otherPartial", heldTotalBytes: 2000 } });
    await press("ask-no");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(puts).toHaveLength(1);
  });
});
