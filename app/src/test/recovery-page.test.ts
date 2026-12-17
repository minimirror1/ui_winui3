import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * `public/recovery.html` is what the app shows in safe mode, when the React bundle may be the thing
 * that is broken: one self-contained file with an inline script. These tests read it from disk and
 * run it in its own jsdom window (`runScripts: "dangerously"`), once per scenario, with
 * `__TAURI__` / `__TAURI_INTERNALS__` mocked in before the page script starts, so each case sees
 * exactly what the webview would hand it. The status payloads are the Rust golden sample
 * (`acc-update/tests/fixtures/updater-status.golden.json`) and variants of it.
 */

const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const HTML = readFileSync(path.join(APP_DIR, "public", "recovery.html"), "utf-8");
const SCRIPT = /<script>([\s\S]*?)<\/script>/.exec(HTML)?.[1] ?? "";
const STYLE = /<style>([\s\S]*?)<\/style>/.exec(HTML)?.[1] ?? "";

type Status = Record<string, unknown>;

const GOLDEN = JSON.parse(
  readFileSync(
    path.join(APP_DIR, "src-tauri/crates/acc-update/tests/fixtures/updater-status.golden.json"),
    "utf-8",
  ),
) as Status;

/** The golden sample with everything optional switched off. */
const IDLE: Status = {
  ...GOLDEN,
  state: "idle",
  available: null,
  progress: null,
  error: null,
  required: false,
  notConfiguredReason: null,
  safeMode: null,
  waitingFor: [],
  launchFailure: null,
};
const DOWNLOADING: Status = {
  ...IDLE,
  state: "downloading",
  available: GOLDEN.available,
  progress: GOLDEN.progress,
};

const STATES = [
  "notConfigured",
  "idle",
  "checking",
  "upToDate",
  "available",
  "downloading",
  "installing",
  "error",
];
const BUSY_STATES = ["notConfigured", "checking", "downloading", "installing"];
const SAFE_MODES = ["cliFlag", "envVar", "crashLoop"];
const STAGES = [
  "dns",
  "tcp",
  "tls",
  "http",
  "manifest",
  "signature",
  "download",
  "install",
  "config",
];
const NOT_CONFIGURED = ["emptyPubkey", "invalidPubkey", "noEndpoints"];
const BUSY_REASONS = ["motionTransfer", "relayUnlock"];

const EN = {
  title: "Started in safe mode",
  unavailable: "Tauri is not available in this window, so app features cannot be used.",
  install: "Update now",
  check: "Check for updates",
};
const KO = {
  title: "안전 모드로 시작했습니다",
  unavailable: "이 창에서는 앱 기능을 사용할 수 없습니다.",
  install: "지금 업데이트",
  check: "업데이트 확인",
};
const REASON_TEXT: Record<string, { en: string; ko: string }> = {
  cliFlag: {
    en: "The app was started with --safe-mode.",
    ko: "--safe-mode 옵션으로 시작했습니다.",
  },
  envVar: {
    en: "The ACC_SAFE_MODE environment variable is set.",
    ko: "환경 변수 ACC_SAFE_MODE가 설정되어 있습니다.",
  },
  crashLoop: {
    en: "The app failed to start twice in a row.",
    ko: "앱이 연속으로 두 번 시작에 실패했습니다.",
  },
};

// ---------------------------------------------------------------------------------------------
// Running the page

type PageWindow = Window & typeof globalThis;
type Invoke = (cmd: string, args?: unknown) => unknown;
type Listener = (event: { payload: unknown }) => void;

// jsdom ships no type declarations (and none may be added), so it is loaded untyped and described
// by the little this file uses.
const { JSDOM } = createRequire(import.meta.url)("jsdom") as {
  JSDOM: new (html: string, options: object) => { window: PageWindow };
};

const STORAGE_BLOCKED = Symbol("storage blocked");

interface LoadOptions {
  /**
   * Which Tauri global the window gets: `both` is the preferred `core.invoke` plus the internals,
   * `empty` is the globals present with nothing usable in them.
   */
  tauri?: "none" | "internals" | "core" | "both" | "empty";
  invoke?: Invoke;
  listen?: (name: string, listener: Listener) => unknown;
  /** `navigator.language`. */
  language?: string;
  /** `localStorage['acc:language']`, or a storage that throws. */
  stored?: string | typeof STORAGE_BLOCKED;
}

const answer = (status: Status) => () => Promise.resolve(status);

const open: PageWindow[] = [];

function loadPage(options: LoadOptions = {}) {
  const { tauri = "none", language = "en-US", stored } = options;
  const errors: string[] = [];
  const listeners: Listener[] = [];
  const invoke = vi.fn<Invoke>(options.invoke ?? (() => Promise.reject(new Error("unanswered"))));
  const internalsInvoke = vi.fn<Invoke>(() => Promise.reject(new Error("wrong transport")));
  const listen = vi.fn((_name: string, listener: Listener) => {
    listeners.push(listener);
    return Promise.resolve(() => {});
  });

  const { window } = new JSDOM(HTML, {
    runScripts: "dangerously",
    url: "http://localhost/recovery.html",
    beforeParse(win: PageWindow) {
      win.addEventListener("error", (event) => errors.push(event.message));
      Object.defineProperty(win.navigator, "language", { value: language, configurable: true });
      if (stored === STORAGE_BLOCKED) {
        Object.defineProperty(win, "localStorage", {
          get() {
            throw new Error("storage blocked");
          },
          configurable: true,
        });
      } else if (stored !== undefined) {
        win.localStorage.setItem("acc:language", stored);
      }
      if (tauri === "internals") {
        Object.assign(win, { __TAURI_INTERNALS__: { invoke } });
      } else if (tauri === "core") {
        Object.assign(win, {
          __TAURI__: { core: { invoke }, event: { listen: options.listen ?? listen } },
        });
      } else if (tauri === "empty") {
        Object.assign(win, { __TAURI__: {}, __TAURI_INTERNALS__: {} });
      } else if (tauri === "both") {
        Object.assign(win, {
          __TAURI__: { core: { invoke } },
          __TAURI_INTERNALS__: { invoke: internalsInvoke },
        });
      }
    },
  });
  open.push(window);

  const byId = (id: string) => window.document.getElementById(id) as HTMLElement;
  return {
    window,
    errors,
    invoke,
    internalsInvoke,
    listen,
    listeners,
    byId,
    text: (id: string) => byId(id).textContent,
    button: (id: "install" | "check") => byId(id) as HTMLButtonElement,
    /** What the Rust side's `updater://status` event would deliver. */
    emit: (status: Status) => listeners[0]({ payload: status }),
  };
}

/** Lets the page's promise chains run. */
const settle = () => vi.advanceTimersByTimeAsync(0);

async function openPage(options: LoadOptions = {}) {
  const page = loadPage(options);
  await settle();
  return page;
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  for (const window of open.splice(0)) {
    window.close();
  }
  vi.useRealTimers();
});

// ---------------------------------------------------------------------------------------------
// Contrast, from the page's own colour variables

function rootColors(): Record<string, string> {
  return Object.fromEntries(
    [...STYLE.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})\s*;/gi)].map((m) => [m[1], m[2]]),
  );
}

function luminance(hex: string): number {
  const n = Number.parseInt(hex.slice(1), 16);
  const channel = (value: number) => {
    const v = value / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return (
    0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255)
  );
}

function contrast(fg: string, bg: string): number {
  const [hi, lo] = [luminance(fg), luminance(bg)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// ---------------------------------------------------------------------------------------------

describe("recovery.html: a self-contained file", () => {
  it("has one inline script and no external requests of any kind", () => {
    expect(HTML.match(/<script\b/gi)).toHaveLength(1);
    expect(HTML).not.toMatch(/<script\b[^>]*\bsrc\s*=/i);
    expect(HTML).not.toMatch(/\btype\s*=\s*["']?module/i);
    expect(HTML).not.toMatch(/<link\b/i);
    // src= / href= / action= / srcset= pointing at http(s) or a protocol-relative URL
    expect(HTML).not.toMatch(
      /\b(?:src|href|action|srcset|poster|data)\s*=\s*["']?\s*(?:https?:)?\/\//i,
    );
    expect(STYLE).not.toMatch(/@import|url\(/i);
    expect(SCRIPT).not.toMatch(
      /\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|importScripts|\bimport\s*\(/,
    );
  });

  it("puts text in with textContent only", () => {
    expect(SCRIPT.length).toBeGreaterThan(0);
    expect(SCRIPT).not.toMatch(
      /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\s*\(|new Function/,
    );
    expect(SCRIPT).toContain("textContent");
  });

  it("declares its language, labels its controls and never removes a focus outline", () => {
    expect(HTML).toMatch(/<html lang="[a-z]{2}"/);
    expect(HTML).toMatch(/<meta name="viewport"/);
    for (const button of HTML.match(/<button\b[^>]*>/g) ?? []) {
      expect(button).toMatch(/type="button"/);
      expect(button).toMatch(/data-i18n="/);
    }
    expect(HTML).toMatch(/role="progressbar"[^>]*aria-valuemin="0"[^>]*aria-valuemax="100"/);
    expect(STYLE).toMatch(/:focus-visible\s*\{\s*outline:\s*2px solid/);
    expect(STYLE).not.toMatch(/outline\s*:\s*(none|0)\b/);
  });

  it("uses no emoji or pictographs", () => {
    expect(HTML).not.toMatch(/\p{Extended_Pictographic}/u);
  });

  it("asks for no device control, settings or API key access", () => {
    const commands = [...SCRIPT.matchAll(/['"](updater_[a-z_]+)['"]/g)].map((m) => m[1]);
    expect([...new Set(commands)].sort()).toEqual([
      "updater_check_now",
      "updater_install_now",
      "updater_status",
    ]);
    expect(SCRIPT).not.toMatch(/apiKey|api_key|localStorage\.setItem|setItem|removeItem/i);
  });

  describe("contrast (WCAG AA) of the colours it declares", () => {
    const c = rootColors();
    const pairs: Array<[string, string, number, string]> = [
      ["fg", "bg", 4.5, "body text"],
      ["muted", "bg", 4.5, "secondary text"],
      ["muted", "surface", 4.5, "disabled button label / secondary text on a panel"],
      ["fg", "surface", 4.5, "<pre> text"],
      ["on-accent", "accent", 4.5, "primary button label"],
      ["danger", "bg", 4.5, "error text"],
      ["caution", "caution-bg", 4.5, "update-required banner"],
      ["accent", "bg", 3, "focus outline"],
      ["accent", "surface", 3, "progress fill on its track"],
    ];
    it.each(pairs)("%s on %s is at least %d:1 (%s)", (fg, bg, minimum) => {
      expect(c[fg], `--${fg}`).toBeDefined();
      expect(c[bg], `--${bg}`).toBeDefined();
      expect(contrast(c[fg], c[bg])).toBeGreaterThanOrEqual(minimum);
    });
  });
});

describe("recovery.html: in a plain browser (no Tauri)", () => {
  it.each([
    ["ko", KO],
    ["en", EN],
  ] as const)(
    "renders a clear 'not available' state with disabled buttons (%s)",
    async (lang, text) => {
      const page = await openPage({ tauri: "none", stored: lang });
      vi.advanceTimersByTime(10_000); // nothing may be scheduled that throws

      expect(page.errors).toEqual([]);
      expect(page.window.document.documentElement.lang).toBe(lang);
      expect(page.window.document.title).toBe(text.title);
      expect(page.text("title")).toBe(text.title);
      expect(page.text("state")).toBe(text.unavailable);
      expect(page.text("version")).toBe("—");
      expect(page.button("install").textContent).toBe(text.install);
      expect(page.button("check").textContent).toBe(text.check);
      expect(page.button("install").disabled).toBe(true);
      expect(page.button("check").disabled).toBe(true);
      expect(page.byId("download").hidden).toBe(true);
      expect(page.byId("errors").hidden).toBe(true);
      expect(page.byId("reason").hidden).toBe(true);
      expect(page.byId("required").hidden).toBe(true);
      expect(page.text("failure")).toBe("");
    },
  );

  it("treats Tauri globals with no invoke in them as no Tauri", async () => {
    const page = await openPage({ tauri: "empty", stored: "en" });
    vi.advanceTimersByTime(10_000);
    expect(page.errors).toEqual([]);
    expect(page.text("state")).toBe(EN.unavailable);
    expect(page.button("check").disabled).toBe(true);
  });
});

describe.each(["internals", "core"] as const)(
  "recovery.html: through the %s transport",
  (tauri) => {
    it("reads the status, shows the version and keeps polling every 1.5 s", async () => {
      let current: Status = { ...IDLE, currentVersion: "1.1.19" };
      const page = await openPage({ tauri, invoke: () => Promise.resolve(current), stored: "en" });

      expect(page.invoke).toHaveBeenCalledTimes(1);
      expect(page.invoke.mock.calls[0][0]).toBe("updater_status");
      expect(page.text("version")).toBe("1.1.19");
      expect(page.text("state")).toBe("Updates have not been checked yet.");

      current = { ...DOWNLOADING, currentVersion: "1.1.19" };
      await vi.advanceTimersByTimeAsync(1499);
      expect(page.invoke).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(page.invoke).toHaveBeenCalledTimes(2);
      expect(page.text("state")).toBe("Downloading version 1.1.20…");

      await vi.advanceTimersByTimeAsync(3000);
      expect(page.invoke).toHaveBeenCalledTimes(4);
      expect(page.errors).toEqual([]);
    });

    it("calls the matching command from each button and shows the status it returns", async () => {
      const downloading = DOWNLOADING;
      const checking: Status = { ...IDLE, state: "checking" };
      const page = await openPage({
        tauri,
        stored: "en",
        invoke: (cmd) =>
          Promise.resolve(
            cmd === "updater_install_now"
              ? downloading
              : cmd === "updater_check_now"
                ? checking
                : IDLE,
          ),
      });

      page.button("check").click();
      await settle();
      expect(page.invoke.mock.calls.map((call) => call[0])).toEqual([
        "updater_status",
        "updater_check_now",
      ]);
      expect(page.text("state")).toBe("Checking for updates…");
      expect(page.button("install").disabled).toBe(true);

      // back to idle on the next poll, then install
      await vi.advanceTimersByTimeAsync(1500);
      expect(page.text("state")).toBe("Updates have not been checked yet.");
      page.button("install").click();
      await settle();
      expect(page.invoke.mock.calls.at(-1)?.[0]).toBe("updater_install_now");
      expect(page.text("state")).toBe("Downloading version 1.1.20…");
      expect(page.button("check").disabled).toBe(true);
    });
  },
);

describe("recovery.html: which Tauri global it uses", () => {
  it("prefers __TAURI__.core.invoke and passes no arguments", async () => {
    const page = await openPage({ tauri: "both", invoke: answer(IDLE) });
    expect(page.invoke.mock.calls[0]).toEqual(["updater_status"]);
    expect(page.internalsInvoke).not.toHaveBeenCalled();
    expect(page.button("check").disabled).toBe(false);
  });

  it("falls back to __TAURI_INTERNALS__.invoke(cmd, args)", async () => {
    const page = await openPage({ tauri: "internals", invoke: answer(IDLE) });
    expect(page.invoke.mock.calls[0]).toEqual(["updater_status", {}]);
  });
});

describe("recovery.html: what it shows", () => {
  const show = (status: Status, stored: "en" | "ko" = "en") =>
    openPage({ tauri: "internals", invoke: answer(status), stored });

  it.each(SAFE_MODES)("explains safe mode '%s' in plain words, in both languages", async (mode) => {
    for (const lang of ["en", "ko"] as const) {
      const page = await show({ ...IDLE, safeMode: mode }, lang);
      expect(page.text("reason")).toBe(REASON_TEXT[mode][lang]);
      expect(page.byId("reason").hidden).toBe(false);
    }
  });

  it("shows no reason when the status carries none", async () => {
    const page = await show(IDLE);
    expect(page.byId("reason").hidden).toBe(true);
  });

  it("shows the golden sample's error, endpoint and elapsed time, and the launch failure in a <pre>", async () => {
    const en = await show(GOLDEN);
    expect(en.text("error-main")).toBe("TLS certificate: certificate expired");
    expect(en.text("error-meta")).toBe(
      "https://updates.example.com/acc/stable/latest.json · took 123 ms",
    );
    expect(en.byId("errors").hidden).toBe(false);
    expect(en.byId("launch-text").tagName).toBe("PRE");
    expect(en.text("launch-text")).toBe("panic at lib.rs:1:1: boom");

    const ko = await show(GOLDEN, "ko");
    expect(ko.text("error-main")).toBe("TLS 인증서: certificate expired");
    expect(ko.text("error-meta")).toBe(
      "https://updates.example.com/acc/stable/latest.json · 걸린 시간 123 ms",
    );
  });

  it("hides the error section when there is neither an error nor a launch failure", async () => {
    const page = await show(IDLE);
    expect(page.byId("errors").hidden).toBe(true);

    const onlyLaunch = await show({ ...IDLE, launchFailure: "boom" });
    expect(onlyLaunch.byId("errors").hidden).toBe(false);
    expect(onlyLaunch.byId("update-error").hidden).toBe(true);
    expect(onlyLaunch.byId("launch").hidden).toBe(false);

    const onlyError = await show({
      ...IDLE,
      state: "error",
      error: { endpoint: null, stage: "config", detail: "no endpoint", elapsedMs: 0 },
    });
    expect(onlyError.text("error-main")).toBe("Update configuration: no endpoint");
    expect(onlyError.byId("error-meta").hidden).toBe(true);
    expect(onlyError.byId("launch").hidden).toBe(true);
  });

  it("never turns text from a remote host into markup", async () => {
    const hostile = '<img src=x onerror="window.__pwned=1">';
    const page = await show({
      ...IDLE,
      state: "error",
      currentVersion: "<i>1.1.19</i>",
      error: {
        endpoint: 'https://x.example/"><script>window.__pwned=1</script>',
        stage: "manifest",
        detail: hostile,
        elapsedMs: 5,
      },
      launchFailure: `<b>boom</b>${hostile}`,
    });
    const { document } = page.window;

    expect(document.querySelectorAll("img, b, i, [onerror]")).toHaveLength(0);
    expect(document.querySelectorAll("script")).toHaveLength(1); // the page's own
    expect((page.window as unknown as Record<string, unknown>).__pwned).toBeUndefined();
    expect(page.text("version")).toBe("<i>1.1.19</i>");
    expect(page.text("error-main")).toBe(`Update manifest: ${hostile}`);
    expect(page.text("error-meta")).toContain('"><script>window.__pwned=1</script>');
    expect(page.text("launch-text")).toBe(`<b>boom</b>${hostile}`);
  });

  it("fills in the version literally, even if it looks like a replacement pattern", async () => {
    const page = await show({
      ...IDLE,
      state: "available",
      available: { ...(GOLDEN.available as object), version: "$&-$1" },
    });
    expect(page.text("state")).toBe("Version $&-$1 is available.");
  });

  it("shows an unknown enum value as it is instead of throwing", async () => {
    const page = await show({
      ...IDLE,
      state: "somethingNew",
      safeMode: "futureReason",
      error: { endpoint: null, stage: "futureStage", detail: "d", elapsedMs: 0 },
    });
    expect(page.errors).toEqual([]);
    expect(page.text("state")).toBe("somethingNew");
    expect(page.text("reason")).toBe("futureReason");
    expect(page.text("error-main")).toBe("futureStage: d");
  });

  describe("download progress", () => {
    it("is a progressbar with aria values while downloading", async () => {
      const page = await show(DOWNLOADING);
      const bar = page.byId("bar");
      expect(page.byId("download").hidden).toBe(false);
      expect(bar.getAttribute("role")).toBe("progressbar");
      expect(bar.getAttribute("aria-valuemin")).toBe("0");
      expect(bar.getAttribute("aria-valuemax")).toBe("100");
      expect(bar.getAttribute("aria-valuenow")).toBe("25");
      expect(bar.getAttribute("aria-valuetext")).toBe("1.0 MB / 4.0 MB (25%)");
      expect(bar.getAttribute("aria-label")).toBe("Download progress");
      expect(page.byId("fill").style.width).toBe("25%");
      expect(page.text("progress-text")).toBe("1.0 MB / 4.0 MB (25%)");
    });

    it("is indeterminate (no aria-valuenow) when the server announced no length", async () => {
      for (const total of [null, 0]) {
        const page = await show({ ...DOWNLOADING, progress: { downloaded: 1048576, total } });
        const bar = page.byId("bar");
        expect(bar.hasAttribute("aria-valuenow")).toBe(false);
        expect(bar.getAttribute("aria-valuetext")).toBe("1.0 MB");
        expect(page.text("progress-text")).toBe("1.0 MB");
      }
    });

    it("clamps to 100 % and is hidden outside the downloading state", async () => {
      const over = await show({ ...DOWNLOADING, progress: { downloaded: 9, total: 4 } });
      expect(over.byId("bar").getAttribute("aria-valuenow")).toBe("100");

      for (const state of STATES.filter((s) => s !== "downloading")) {
        const page = await show({ ...DOWNLOADING, state, waitingFor: [] });
        expect(page.byId("download").hidden, state).toBe(true);
      }
    });
  });

  it("shows the update-required banner only when required", async () => {
    const required = await show({ ...IDLE, required: true });
    expect(required.byId("required").hidden).toBe(false);
    expect(required.text("required")).toBe(
      "An update is required for this version. Please update to the latest release.",
    );
    const ko = await show({ ...IDLE, required: true }, "ko");
    expect(ko.text("required")).toBe(
      "이 버전은 업데이트가 필요합니다. 최신 버전으로 업데이트해 주십시오.",
    );

    const notRequired = await show(IDLE);
    expect(notRequired.byId("required").hidden).toBe(true);
  });

  it("says what an install is waiting for, only while installing", async () => {
    const waiting = await show({
      ...IDLE,
      state: "installing",
      available: GOLDEN.available,
      waitingFor: BUSY_REASONS,
    });
    expect(waiting.byId("waiting").hidden).toBe(false);
    expect(waiting.text("waiting")).toBe(
      "The app restarts once this is finished: motion file transfer, relay unlock",
    );
    const ko = await show(
      { ...IDLE, state: "installing", available: GOLDEN.available, waitingFor: BUSY_REASONS },
      "ko",
    );
    expect(ko.text("waiting")).toBe(
      "다음 작업이 끝나면 다시 시작합니다: 모션 파일 전송, 릴레이 잠금 해제",
    );

    const nothing = await show({
      ...IDLE,
      state: "installing",
      available: GOLDEN.available,
      waitingFor: [],
    });
    expect(nothing.byId("waiting").hidden).toBe(true);
    const stale = await show({ ...DOWNLOADING, waitingFor: BUSY_REASONS });
    expect(stale.byId("waiting").hidden).toBe(true);
  });

  it("gives the not-configured reason and keeps both buttons off", async () => {
    const page = await show({
      ...IDLE,
      state: "notConfigured",
      notConfiguredReason: "emptyPubkey",
    });
    expect(page.text("state")).toBe("Updates are not configured.");
    expect(page.text("detail")).toBe("The update signing key is empty.");
    expect(page.byId("detail").hidden).toBe(false);
    expect(page.button("install").disabled).toBe(true);
    expect(page.button("check").disabled).toBe(true);
  });

  it("marks a rollback as going back to the previous release", async () => {
    const page = await show({
      ...IDLE,
      state: "available",
      available: { ...(GOLDEN.available as object), version: "1.1.18", kind: "rollback" },
    });
    expect(page.text("state")).toBe(
      "Version 1.1.18 is available. (going back to the previous release)",
    );
  });

  it.each(STATES)("state '%s': buttons follow the busy matrix", async (state) => {
    const page = await show({ ...IDLE, state, available: GOLDEN.available });
    const off = BUSY_STATES.includes(state);
    expect(page.button("install").disabled).toBe(off);
    expect(page.button("check").disabled).toBe(off);
  });

  it("keeps the buttons off until the first status arrives", async () => {
    const page = await openPage({
      tauri: "internals",
      invoke: () => new Promise(() => {}),
      stored: "en",
    });
    expect(page.text("state")).toBe("Loading status…");
    expect(page.button("install").disabled).toBe(true);
    expect(page.button("check").disabled).toBe(true);
  });

  it.each(["ko", "en"] as const)("translates everything it can show (%s)", async (lang) => {
    const page = await openPage({ tauri: "core", invoke: answer(IDLE), stored: lang });
    const shown: Array<[string, string, string]> = []; // [what, key, text]
    const push = (overrides: Status) =>
      page.emit({ ...IDLE, available: GOLDEN.available, ...overrides });

    for (const state of STATES) {
      push({ state });
      shown.push(["state", state, page.text("state") ?? ""]);
    }
    for (const mode of SAFE_MODES) {
      push({ safeMode: mode });
      shown.push(["reason", mode, page.text("reason") ?? ""]);
    }
    for (const stage of STAGES) {
      push({ state: "error", error: { endpoint: null, stage, detail: "d", elapsedMs: 0 } });
      shown.push(["stage", stage, (page.text("error-main") ?? "").replace(/: d$/, "")]);
    }
    for (const reason of NOT_CONFIGURED) {
      push({ state: "notConfigured", notConfiguredReason: reason });
      shown.push(["notConfigured", reason, page.text("detail") ?? ""]);
    }
    for (const reason of BUSY_REASONS) {
      push({ state: "installing", waitingFor: [reason] });
      shown.push(["busy", reason, (page.text("waiting") ?? "").replace(/^[^:]*: /, "")]);
    }
    push({ state: "downloading", progress: GOLDEN.progress, required: true });
    shown.push(["progress label", "", page.byId("bar").getAttribute("aria-label") ?? ""]);
    shown.push(["required", "", page.text("required") ?? ""]);
    shown.push(["title", "", page.text("title") ?? ""]);

    for (const [what, key, text] of shown) {
      const label = `${what} ${key} -> "${text}"`;
      expect(text, label).not.toBe("");
      expect(text, label).not.toBe(key);
      expect(text, label).not.toContain("{v}");
      if (lang === "ko") {
        expect(text, label).toMatch(/[가-힣]/);
      } else {
        expect(text, label).not.toMatch(/[가-힣]/);
      }
    }
  });
});

describe("recovery.html: actions and failures", () => {
  it("disables both buttons while a command is in flight, then shows its result", async () => {
    let finish: (status: Status) => void = () => {};
    const page = await openPage({
      tauri: "internals",
      stored: "en",
      invoke: (cmd) =>
        cmd === "updater_check_now"
          ? new Promise((resolve) => (finish = resolve))
          : Promise.resolve(IDLE),
    });
    expect(page.button("check").disabled).toBe(false);

    page.button("check").click();
    expect(page.button("install").disabled).toBe(true);
    expect(page.button("check").disabled).toBe(true);
    page.button("check").click(); // ignored while disabled
    await settle();
    expect(page.invoke.mock.calls.filter((call) => call[0] === "updater_check_now")).toHaveLength(
      1,
    );

    finish({ ...IDLE, state: "upToDate" });
    await settle();
    expect(page.text("state")).toBe("You are up to date.");
    expect(page.button("check").disabled).toBe(false);
  });

  it("surfaces a failed command in a live region, re-enables the buttons and clears it on the next try", async () => {
    let fail: unknown = new Error("disk full");
    const page = await openPage({
      tauri: "internals",
      stored: "en",
      invoke: (cmd) =>
        cmd === "updater_install_now" && fail ? Promise.reject(fail) : Promise.resolve(IDLE),
    });
    const region = page.byId("failure");
    expect(region.getAttribute("role")).toBe("alert");
    expect(region.getAttribute("aria-live")).toBe("assertive");

    page.button("install").click();
    await settle();
    expect(region.textContent).toBe("The request failed: disk full");
    expect(page.button("install").disabled).toBe(false);
    expect(page.button("check").disabled).toBe(false);

    // a poll must not wipe an action's failure before it can be read
    await vi.advanceTimersByTimeAsync(1500);
    expect(region.textContent).toBe("The request failed: disk full");

    fail = "plain string error";
    page.button("install").click();
    expect(region.textContent).toBe("");
    await settle();
    expect(region.textContent).toBe("The request failed: plain string error");
    expect(page.errors).toEqual([]);
  });

  it("shows a failed status poll, and drops the message once a poll succeeds", async () => {
    let calls = 0;
    const page = await openPage({
      tauri: "internals",
      stored: "en",
      invoke: () => (++calls === 1 ? Promise.reject(new Error("offline")) : Promise.resolve(IDLE)),
    });
    expect(page.text("failure")).toBe("The request failed: offline");
    expect(page.button("check").disabled).toBe(true); // no status yet

    await vi.advanceTimersByTimeAsync(1500);
    expect(page.text("failure")).toBe("");
    expect(page.button("check").disabled).toBe(false);
  });

  it("treats an answer that is not a status as a failure", async () => {
    const page = await openPage({
      tauri: "internals",
      stored: "en",
      invoke: answer(null as unknown as Status),
    });
    expect(page.text("failure")).toContain("unexpected response");
    expect(page.errors).toEqual([]);
  });

  it("does not start a second poll while one is still waiting", async () => {
    const page = await openPage({ tauri: "internals", invoke: () => new Promise(() => {}) });
    await vi.advanceTimersByTimeAsync(6000);
    expect(page.invoke).toHaveBeenCalledTimes(1);
  });

  it("ignores an older poll answer that arrives after a newer action answer", async () => {
    const late: Array<(status: Status) => void> = [];
    let statusCalls = 0;
    const page = await openPage({
      tauri: "internals",
      stored: "en",
      invoke: (cmd) => {
        if (cmd === "updater_install_now") {
          return Promise.resolve(DOWNLOADING);
        }
        return ++statusCalls === 1
          ? Promise.resolve(IDLE)
          : new Promise((resolve) => late.push(resolve));
      },
    });
    await vi.advanceTimersByTimeAsync(1500); // poll #2 is now waiting
    expect(late).toHaveLength(1);

    page.button("install").click();
    await settle();
    expect(page.text("state")).toBe("Downloading version 1.1.20…");

    late[0](IDLE); // the stale answer
    await settle();
    expect(page.text("state")).toBe("Downloading version 1.1.20…");
  });
});

describe("recovery.html: status events", () => {
  it("applies an updater://status event at once, on top of polling", async () => {
    const page = await openPage({ tauri: "core", invoke: answer(IDLE), stored: "en" });
    expect(page.listen).toHaveBeenCalledTimes(1);
    expect(page.listen.mock.calls[0][0]).toBe("updater://status");

    page.emit(DOWNLOADING);
    expect(page.text("state")).toBe("Downloading version 1.1.20…");
    expect(page.byId("bar").getAttribute("aria-valuenow")).toBe("25");

    // not a status: ignored
    page.listeners[0]({ payload: { nonsense: true } });
    page.listeners[0]({ payload: null });
    expect(page.text("state")).toBe("Downloading version 1.1.20…");
  });

  it("keeps polling when listening is refused or throws", async () => {
    for (const listen of [
      () => Promise.reject(new Error("no permission")),
      () => {
        throw new Error("no event api");
      },
    ]) {
      const page = await openPage({ tauri: "core", invoke: answer(IDLE), listen, stored: "en" });
      await vi.advanceTimersByTimeAsync(1500);
      expect(page.invoke).toHaveBeenCalledTimes(2);
      expect(page.errors).toEqual([]);
    }
  });
});

describe("recovery.html: language", () => {
  it.each([
    // stored, navigator.language, expected
    ["en", "ko-KR", "en"],
    ["ko", "en-US", "ko"],
    [undefined, "ko-KR", "ko"],
    [undefined, "ko", "ko"],
    [undefined, "en-US", "en"],
    [undefined, "fr-FR", "en"],
    ["fr", "ko-KR", "ko"],
    ["fr", "en-US", "en"],
    ["", "ko-KR", "ko"],
    [STORAGE_BLOCKED, "ko-KR", "ko"],
    [STORAGE_BLOCKED, "en-US", "en"],
  ] as const)("stored %s, navigator %s -> %s", async (stored, language, expected) => {
    const page = await openPage({ tauri: "none", stored, language });
    expect(page.errors).toEqual([]);
    expect(page.window.document.documentElement.lang).toBe(expected);
    expect(page.text("title")).toBe(expected === "ko" ? KO.title : EN.title);
  });
});
