import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { releaseNotes } from "@/data/release-notes";
import enJson from "@/i18n/en.json";
import koJson from "@/i18n/ko.json";
import { getTopic } from "@/manual";
import { searchManual } from "@/manual/search";

/**
 * Guard for "operating hours reach a device only when the operator presses a send button".
 *
 * WinUI pushed the store's schedule to every device at startup and again at each top of the hour,
 * with a "자동 동기화까지 N초" badge counting down on the Operating Hours page. That was removed on
 * purpose: an unattended SET_OPERATE_TIME write can overwrite a schedule an installer set on site.
 * The UI half of that removal lives here; the Rust half is
 * `acc-backend/tests/no_auto_operating_hours_send.rs`.
 *
 * The one background write is a date override the operator registered (「날짜별 예외」), and it is the
 * Rust worker's: the UI only edits the list, from a click, through one store.
 *
 * Source files are read from disk so the checks cover everything under `src/` — events, CSS, i18n,
 * the manual — not just the modules a component test happens to import.
 */

const SRC_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const THIS_FILE = "test/no-auto-operating-hours-send.test.ts";

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full, out);
    } else {
      out.push(full);
    }
  }
  return out;
}

interface SourceFile {
  path: string;
  text: string;
}

/** Every file under `src/` — path relative to `src/` with `/` separators — minus this guard. */
const FILES: SourceFile[] = walk(SRC_DIR)
  .map((file) => ({
    path: path.relative(SRC_DIR, file).split(path.sep).join("/"),
    text: readFileSync(file, "utf-8"),
  }))
  .filter((file) => file.path !== THIS_FILE);

const APP_SOURCES = FILES.filter(
  (file) => /\.tsx?$/.test(file.path) && !/\.test\.tsx?$/.test(file.path),
);

/** The IPC module that holds the only `invoke` of the device-write commands. */
const OPERATING_HOURS_IPC = "ipc/operatingHours.ts";

/** Both device-write command names: `ops_send_to_device` is also the start of `ops_send_to_device_range`. */
const SEND_COMMAND = /ops_send_to_device/;

/** The IPC module that holds the only `invoke` of the date-override commands. */
const DATE_OVERRIDE_IPC = "ipc/dateOverride.ts";

/**
 * Every string literal in `source` that names a device-write command — or one `pattern` matches.
 * Parsed rather than grepped, so a command named in a comment (`ipc/events.ts` documents one) does
 * not count while an `invoke("ops_send_to_device_range", …)` anywhere does.
 */
function sendCommandLiterals(
  relativePath: string,
  source: string,
  pattern: RegExp = SEND_COMMAND,
): string[] {
  const file = ts.createSourceFile(relativePath, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isStringLiteralLike(node) && pattern.test(node.text)) {
      found.push(node.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

/** What `stores/dateOverride` can change or ask the worker to do — every action but its two reads. */
const OVERRIDE_ACTIONS = [
  "saveOverride",
  "deleteOverride",
  "setOverrideEnabled",
  "reincludeOverrideDevice",
  "retryFailedOverrides",
  "retryOverrideDevice",
  "reconcileOverrides",
  "resolveOverrideConflict",
];

/**
 * The date-override wrappers and store actions named anywhere inside a `useEffect`/`setInterval`/`setTimeout` call in
 * `source` — code that runs without a click. The two reads are left out: a page loads its list.
 */
function unattendedOverrideCalls(relativePath: string, source: string): string[] {
  const file = ts.createSourceFile(relativePath, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: string[] = [];
  const visit = (node: ts.Node, unattended: boolean) => {
    const callee = ts.isCallExpression(node) ? node.expression : null;
    const name = callee && (ts.isPropertyAccessExpression(callee) ? callee.name.text : callee.getText(file));
    const inside = unattended || /^(useEffect|useLayoutEffect|setInterval|setTimeout)$/.test(name ?? "");
    if (
      inside &&
      ts.isIdentifier(node) &&
      (/^dateOverride(?!List$|GetAudit$)[A-Z]/.test(node.text) || OVERRIDE_ACTIONS.includes(node.text))
    ) {
      found.push(node.text);
    }
    ts.forEachChild(node, (child) => visit(child, inside));
  };
  visit(file, false);
  return found;
}

function pathsMatching(files: SourceFile[], pattern: RegExp): string[] {
  return files
    .filter((file) => pattern.test(file.text))
    .map((file) => file.path)
    .sort();
}

describe("the auto-sync countdown is gone from the UI", () => {
  it("scan found the source tree", () => {
    // A walk that silently found nothing would pass every assertion below.
    expect(FILES.length).toBeGreaterThan(100);
    expect(FILES.some((file) => file.path === "routes/operating-hours/DevicePane.tsx")).toBe(true);
  });

  it("has no countdown badge component, event, glyph, color token or i18n key", () => {
    expect(
      existsSync(path.join(SRC_DIR, "routes/operating-hours/AutosyncCountdownBadge.tsx")),
    ).toBe(false);

    // Component, `ops://autosync-countdown`, `OPS_AUTOSYNC_*`, `--ops-autosync-badge-bg`,
    // `OperatingHours_AutosyncCountdown`: every spelling of the removed feature.
    expect(pathsMatching(FILES, /autosync/i)).toEqual([]);
  });

  it("keeps the Korean and English copy free of an auto-sync string", () => {
    for (const [lang, json] of [
      ["ko", koJson],
      ["en", enJson],
    ] as const) {
      const offending = Object.entries(json)
        .filter(([key, value]) => /autosync/i.test(key) || /자동 ?동기화|auto-?sync/i.test(value))
        .map(([key]) => key);

      expect({ lang, offending }).toEqual({ lang, offending: [] });
    }
  });
});

describe("the operating-hours manual", () => {
  /** Phrases that would promise an automatic, startup, hourly or scheduled push to the devices. */
  const AUTO_SEND_CLAIM: Record<"ko" | "en", RegExp> = {
    ko: /자동(으로)?[^.\n]{0,20}(동기화|전송|보내|보냅)|매 ?시(간| 정각)?|정각|정시|시간마다/,
    en: /auto-?sync|automatic(ally)? (send|push|sync|writ)|(send|sent|push|write|written|sync)\w*\b[^.]{0,40}\bautomatically|hourly|every hour|top of the hour|on the hour/i,
  };

  /** The sentence that tells the operator nothing is sent until they press a button. */
  const PRESS_TO_SEND: Record<"ko" | "en", string> = {
    ko: "직접 눌러야만",
    en: "only when you press a button",
  };

  /** The sentence that tells the operator the buttons work only on a schedule that loaded. */
  const NEEDS_A_LOAD: Record<"ko" | "en", string> = {
    ko: "서버에서 운영시간을 불러온 뒤에만",
    en: "only after the operating hours have been loaded from the server",
  };

  /** The two buttons that are the explicit send path, as the manual names them. */
  const SEND_BUTTONS: Record<"ko" | "en", string[]> = {
    ko: ["이 장치에 보내기", "전체 전송"],
    en: ["Send to this device", "Send to all"],
  };

  it.each([
    ["ko", "운영시간이 자동으로 전송됩니다"],
    ["ko", "운영시간을 자동으로 장치에 전송합니다"],
    ["ko", "서버 값을 자동으로 장치에 보냅니다"],
    ["ko", "자동 전송"],
    ["ko", "매시 정각에 보냅니다"],
    ["en", "Operating hours are sent automatically."],
    ["en", "The program pushes the schedule to every device automatically."],
    ["en", "It writes to the devices every hour."],
  ] as const)("the %s claim pattern catches '%s'", (lang, claim) => {
    // Written so the rule below is not vacuous: the first wording used to slip through.
    expect(AUTO_SEND_CLAIM[lang].test(claim)).toBe(true);
  });

  it.each(["ko", "en"] as const)("claims no startup, hourly or scheduled push (%s)", (lang) => {
    const topic = getTopic(lang, "operating-hours")!;
    const words = topic.keywords.map((keyword) => keyword.word);

    expect(
      [topic.title, topic.summary, topic.body, ...words].filter((text) =>
        AUTO_SEND_CLAIM[lang].test(text),
      ),
    ).toEqual([]);
    // The badge's section and its anchor went with the badge.
    expect(topic.body).not.toContain("자동-동기화-배지");
  });

  it.each(["ko", "en"] as const)(
    "says devices are written only when a button is pressed (%s)",
    (lang) => {
      const { body } = getTopic(lang, "operating-hours")!;

      expect(body).toContain(PRESS_TO_SEND[lang]);
      for (const button of SEND_BUTTONS[lang]) {
        expect(body).toContain(button);
      }
    },
  );

  it.each(["ko", "en"] as const)(
    "says the send buttons work only on a schedule that loaded (%s)",
    (lang) => {
      expect(getTopic(lang, "operating-hours")!.body).toContain(NEEDS_A_LOAD[lang]);
    },
  );

  it.each([
    ["ko", "스케줄 전송"],
    ["en", "send schedule"],
  ] as const)(
    "indexes the send path under a keyword that lands on its section (%s)",
    (lang, keyword) => {
      const entry = getTopic(lang, "operating-hours")!.keywords.find(
        (candidate) => candidate.word === keyword,
      );

      expect(entry?.anchor).toBe("장치에-보내기");
    },
  );

  it.each([
    ["ko", "스케줄 전송"],
    ["ko", "전체 전송"],
    ["en", "send to all"],
    ["en", "send schedule"],
  ] as const)("is what manual search finds for '%s' (%s)", (lang, query) => {
    const topHits = searchManual(lang, query).slice(0, 3);

    expect(topHits.some((hit) => hit.id === "operating-hours")).toBe(true);
  });
});

describe("UI copy about automatic sends", () => {
  /** The keys that may speak of sending by itself, because a registered date override does. */
  const OVERRIDE_KEY = /^(DateOverride_|OperatingHours_Subtab_|OperatingHours_OverrideConflict_|OperatingHours_Device_Override)/;
  const CLAIM = /자동(으로)?[^.\n]{0,20}(동기화|전송|보내|보냅)|매 ?시(간| 정각)?|정각|정시|시간마다/;
  const sentences = (text: string) => text.split(/(?<=\.)\s+|\n/);
  const offending = (entries: [string, string][]) =>
    entries
      .filter(([key, text]) =>
        sentences(text).some((sentence) => CLAIM.test(sentence) && !(OVERRIDE_KEY.test(key) && sentence.includes("예외"))),
      )
      .map(([key]) => key);

  it("promises one only for date overrides, and says so in the same sentence", () => {
    const entries = Object.entries(koJson as Record<string, string>).filter(([key]) =>
      /^(DateOverride_|OperatingHours_)/.test(key),
    );
    expect(entries.length).toBeGreaterThan(200);
    expect(offending(entries)).toEqual([]);
  });

  it("catches a claim outside the feature, and one inside it that does not name it", () => {
    expect(
      offending([
        ["OperatingHours_Device_SendOne", "예외가 없으면 자동으로 전송합니다."],
        ["DateOverride_Dialog_Desc", "예외를 등록합니다. ACC가 자동으로 장치에 전송합니다."],
        ["DateOverride_Summary", "등록한 예외를 자동으로 장치에 전송합니다."],
      ]),
    ).toEqual(["OperatingHours_Device_SendOne", "DateOverride_Dialog_Desc"]);
  });
});

describe("release notes", () => {
  it("never describe an automatic, startup or hourly push of operating hours", () => {
    const patterns = {
      ko: [/운영 ?시간|스케줄|일정/, /자동|매시|정각|정시|시간마다|시작할 때|켤 때/],
      en: [/operating[ -]hours|schedule/i, /automatic|hourly|every hour|on the hour|at startup|when the app starts/i],
      zh: [/运营时间|日程|计划/, /自动|每小时|整点|启动时/],
    } as const;

    const offending = releaseNotes.flatMap((note) =>
      note.items.flatMap((item) =>
        (Object.keys(patterns) as (keyof typeof patterns)[])
          .filter((lang) => {
            const [mentionsOperatingHours, mentionsAutomaticTrigger] = patterns[lang];
            const text = `${item.title[lang]} ${item.body[lang]}`;
            return mentionsOperatingHours.test(text) && mentionsAutomaticTrigger.test(text);
          })
          .map((lang) => `${note.version} (${lang}): ${item.title[lang]}`),
      ),
    );

    expect(offending).toEqual([]);
  });

  it("keep the hourly internet-clock sync, which is a different job from pushing a schedule", () => {
    const clockSync = releaseNotes
      .flatMap((note) => note.items)
      .find((item) => item.title.ko === "인터넷 표준시에 맞춥니다");

    expect(clockSync?.body.ko).toContain("한 시간마다");
  });
});

describe("the device-write IPC has one way in", () => {
  it("is called only by the operating-hours store", () => {
    expect(pathsMatching(APP_SOURCES, /\bopsSendToDevice(Range)?\b/)).toEqual([
      OPERATING_HOURS_IPC,
      "stores/operatingHours/batchSlice.ts",
      "stores/operatingHours/deviceSlice.ts",
    ]);
  });

  it("is invoked by its raw command name only in ipc/operatingHours.ts", () => {
    // A component or store that calls `invoke("ops_send_to_device_range", …)` itself passes every
    // wrapper-name check here, and the page tests mock `@/ipc/operatingHours`, so they never see it.
    const offending = APP_SOURCES.filter(
      (file) => file.path !== OPERATING_HOURS_IPC && sendCommandLiterals(file.path, file.text).length > 0,
    ).map((file) => file.path);
    expect(offending).toEqual([]);

    const wrapper = FILES.find((file) => file.path === OPERATING_HOURS_IPC)!;
    expect(sendCommandLiterals(wrapper.path, wrapper.text).sort()).toEqual([
      "ops_send_to_device",
      "ops_send_to_device_range",
    ]);
  });

  it.each([
    ['setInterval(() => invoke("ops_send_to_device_range", { days }), 3_600_000);', ["ops_send_to_device_range"]],
    ["useEffect(() => { void invokeWithToast(`ops_send_to_device`, args); }, []);", ["ops_send_to_device"]],
    ['const command = "ops_send_to_device"; invoke(command);', ["ops_send_to_device"]],
    ['// invoke("ops_send_to_device")\n/** Emitted by `ops_send_to_device_range`. */ export const x = 1;', []],
    ["opsSendToDeviceRange(1, 5, days);", []],
  ])("finds a raw device-write command in %s", (source, expected) => {
    // The scanner behind the test above, run on the kinds of mutant it exists to catch.
    expect(sendCommandLiterals("routes/operating-hours/OperatingHoursPage.tsx", source)).toEqual(expected);
  });

  it("is reached from the store only through DevicePane's two send buttons", () => {
    expect(pathsMatching(APP_SOURCES, /\b(sendToCurrentDevice|sendToAllDevices)\b/)).toEqual([
      "routes/operating-hours/DevicePane.tsx",
      "stores/operatingHours/batchSlice.ts",
      "stores/operatingHours/deviceSlice.ts",
      "stores/operatingHours/overrideSlice.ts",
      "stores/operatingHours/types.ts",
    ]);

    const pane = FILES.find((file) => file.path === "routes/operating-hours/DevicePane.tsx")!.text;
    for (const action of ["sendToCurrentDevice", "sendToAllDevices"]) {
      // Every call of the action is the body of a click handler — none runs on mount or on a timer.
      const calls = pane.match(new RegExp(`${action}\\(\\)`, "g")) ?? [];
      const clickHandlers =
        pane.match(new RegExp(`onClick=\\{\\(\\) => void ${action}\\(\\)\\}`, "g")) ?? [];

      expect({ action, calls: calls.length }).toEqual({ action, calls: 1 });
      expect({ action, clickHandlers: clickHandlers.length }).toEqual({ action, clickHandlers: 1 });
    }
  });

  it("a send held back over a date override goes on only from DevicePane's conflict dialog", () => {
    expect(pathsMatching(APP_SOURCES, /\bsendWithConflictChoice\b/)).toEqual([
      "routes/operating-hours/DevicePane.tsx",
      "stores/operatingHours/overrideSlice.ts",
      "stores/operatingHours/types.ts",
    ]);
    const pane = FILES.find((file) => file.path === "routes/operating-hours/DevicePane.tsx")!.text;
    expect(pane.match(/sendWithConflictChoice\(/g)).toHaveLength(1);
    expect(pane).toContain("onChoose={(choice) => void sendWithConflictChoice(choice)}");
  });

  it("the conflict dialog only answers: it imports no IPC and no store that sends", () => {
    const dialog = FILES.find((file) => file.path === "routes/operating-hours/devicePane/OverrideConflictDialog.tsx")!;
    const imports = [...dialog.text.matchAll(/from "([^"]+)"/g)].map(([, from]) => from);
    expect(imports.length).toBeGreaterThan(5);
    expect(imports.filter((from) => /@\/ipc\/|@\/stores\/|@tauri-apps/.test(from))).toEqual([]);
  });
});

describe("the date-override IPC has one way in", () => {
  const wrappers = [
    ...FILES.find((file) => file.path === DATE_OVERRIDE_IPC)!.text.matchAll(/export function (\w+)/g),
  ].map(([, name]) => name);

  it("names its commands only in ipc/dateOverride.ts", () => {
    const naming = APP_SOURCES.filter(
      (file) => sendCommandLiterals(file.path, file.text, /^date_override_/).length > 0,
    ).map((file) => file.path);
    expect(naming).toEqual([DATE_OVERRIDE_IPC]);
    expect(wrappers.length).toBeGreaterThan(5);
  });

  it("is called only by the date-override store", () => {
    const callers = pathsMatching(APP_SOURCES, new RegExp(`\\b(${wrappers.join("|")})\\b`)).filter(
      (file) => file !== DATE_OVERRIDE_IPC && !file.startsWith("stores/dateOverride/"),
    );
    expect(callers).toEqual([]);
  });

  it("has its store's actions called only by the 날짜별 예외 tab and the weekly send's conflict answer", () => {
    const store = FILES.find((file) => file.path === "stores/dateOverride/index.ts")!.text;
    const actions = new Set([...store.matchAll(/^ {2}(\w+): (?:async )?\([^)]*\) =>/gm)].map(([, name]) => name));
    for (const read of ["load", "applySnapshot", "readOverrideAudit"]) actions.delete(read);
    expect([...actions].sort()).toEqual([...OVERRIDE_ACTIONS].sort());

    const callers = pathsMatching(APP_SOURCES, new RegExp(`\\b(${OVERRIDE_ACTIONS.join("|")})\\b`));
    expect(callers.length).toBeGreaterThan(3);
    expect(
      callers.filter(
        (file) =>
          !file.startsWith("stores/dateOverride/") &&
          !file.startsWith("routes/operating-hours/dateOverride/") &&
          file !== "stores/operatingHours/overrideSlice.ts",
      ),
    ).toEqual([]);
  });

  it("is never edited or retried from an effect or a timer", () => {
    const offending = APP_SOURCES.filter(
      (file) => unattendedOverrideCalls(file.path, file.text).length > 0,
    ).map((file) => file.path);
    expect(offending).toEqual([]);
  });

  it.each([
    ["useEffect(() => { void dateOverrideRetryFailed(); }, []);", ["dateOverrideRetryFailed"]],
    ["React.useEffect(() => { void dateOverrideReconcileNow(); }, []);", ["dateOverrideReconcileNow"]],
    ["setInterval(dateOverrideReconcileNow, 900_000);", ["dateOverrideReconcileNow"]],
    ["useEffect(() => { void saveOverride(input); }, []);", ["saveOverride"]],
    ["useEffect(() => { void dateOverrideList().then(apply); }, []);", []],
    ["const onClick = () => void dateOverrideRetryFailed();", []],
  ])("finds an unattended call in %s", (source, expected) => {
    expect(unattendedOverrideCalls("routes/x.tsx", source)).toEqual(expected);
  });
});
