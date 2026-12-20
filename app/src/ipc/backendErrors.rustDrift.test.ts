import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { describeBackendError } from "./backendErrors";

/**
 * Drift guard: every English error text the Rust side can reject a command with must be classified
 * by `describeBackendError` — otherwise it lands on the generic `BackendError_Unknown` toast with raw
 * English underneath, and nobody notices until an operator does.
 *
 * Reads the production Rust sources the commands reach (no `#[cfg(test)]` blocks, no `tests/`
 * dirs), pulls out `#[error("…")]`, `Err("…")`, `Err(format!("…"` and `const …: &str = "…"`
 * literals, fills every `{…}` placeholder with `1`, and runs the result through the classifier.
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));
// ipc/ → src/ → app/
const TAURI_DIR = path.resolve(HERE, "../../src-tauri");
const CRATES = ["acc-protocol", "acc-xbee", "acc-core", "acc-backend", "acc-link"];

/**
 * Literals that never reach `invoke` as a rejection, so "unknown" is correct for them. Each must
 * still be found in the Rust sources and must still classify as "unknown" (tested below).
 */
const ALLOWLIST: Record<string, string> = {
  // --- Not error messages: constants the `const …: &str` pattern also catches ---
  "application/json; charset=utf-8": "acc-backend http.rs JSON_CONTENT_TYPE, a request header value.",
  "\n[truncated at 65536 bytes]": "acc-backend sse.rs marker appended to a logged SSE rejection body, never a message.",
  "Query the server values before comparing.": "acc-backend compare.rs text inside BackendComparisonDto, not a rejection.",
  "The server values match the local settings.": "acc-backend compare.rs text inside BackendComparisonDto, not a rejection.",
  "Some local settings differ from the server values.":
    "acc-backend compare.rs text inside BackendComparisonDto, not a rejection.",
  "The server result has no value for this field. Check the Store/PC/Object ID.":
    "acc-backend compare.rs text inside BackendComparisonDto, not a rejection.",
  "No local device is mapped to a server Object ID.": "acc-backend compare.rs text inside BackendComparisonDto, not a rejection.",
  // --- Carried in a DTO next to an outcome code / flag the UI words itself ---
  "Device answered offset 1 for a chunk requested at offset 1.":
    "motion_files.rs fold_read_chunk → MotionPullDto detail (outcome pullDeviceError), not a rejection.",
  "Assembled file would exceed the maximum motion file size.":
    "motion_files.rs fold_read_chunk → MotionPullDto detail (outcome pullDeviceError), not a rejection.",
  "File is 1 bytes, exceeding the 1-byte motion file limit.":
    "motion_files.rs validate_push_request → MotionPushDto detail (outcome pushValidationFailed), not a rejection.",
  '"1" is not a direct child of Motion/.':
    "motion_files.rs validate_push_request → MotionPushDto detail (outcome pushValidationFailed), not a rejection.",
  "The file content could not be read, so its integrity cannot be confirmed. Saving is blocked.":
    "acc-protocol firmware.rs READ_FAILURE_SAVE_BLOCK_WARNING → GetFileDto.saveBlockWarning, not a rejection.",
  "Save refused: this file has no intact read on record. Reload the file, then save.":
    "acc-protocol firmware.rs SAVE_NOT_AUTHORIZED → files.rs returns Ok(SaveFileDto) with it as detail.",
  "Power control refused: the relay is not unlocked. Unlock it with the slider and act within 15 seconds.":
    "acc-protocol relay.rs RELAY_NOT_UNLOCKED → power.rs returns Ok(PowerCtrlDto { errorDetail }).",
  "Response too short: 1 bytes.": "acc-core time_sync.rs SntpError → TimeSyncStatusDto.lastError; time_sync_now never rejects.",
  "Not a server response (mode=1).":
    "acc-core time_sync.rs SntpError → TimeSyncStatusDto.lastError; time_sync_now never rejects.",
  "Invalid stratum 1 (kiss-of-death or unsynchronized).":
    "acc-core time_sync.rs SntpError → TimeSyncStatusDto.lastError; time_sync_now never rejects.",
  "Transmit timestamp is zero.": "acc-core time_sync.rs SntpError → TimeSyncStatusDto.lastError; time_sync_now never rejects.",
  "blank line": "acc-protocol mt_sc.rs line detail, inside the read failure of device_read_schedule_file / compare / a date-override job (a DTO field), not a rejection.",
  "1 of 3 fields": "acc-protocol mt_sc.rs line detail, inside the read failure of device_read_schedule_file / compare / a date-override job (a DTO field), not a rejection.",
  "bad flag '1'": "acc-protocol mt_sc.rs line detail, inside the read failure of device_read_schedule_file / compare / a date-override job (a DTO field), not a rejection.",
  "The 1 line is not a valid window.":
    "acc-core date_override device_schedule → a failed job's lastSet.message (DateOverrideSnapshot), not a rejection.",
  // --- Display texts the commands never send: they reject with a wrapper instead ---
  "saved device list could not be read: 1":
    "acc-core SavedDevicesError Display; commands send ui_message() ([savedDevices.readFailed] …) instead.",
  "saved device list is corrupt: 1":
    "acc-core SavedDevicesError Display; commands send ui_message() ([savedDevices.corrupt] …) instead.",
  "saved device list version 1 is newer than this app supports (1)":
    "acc-core SavedDevicesError Display; commands send ui_message() ([savedDevices.newerVersion] …) instead.",
  "invalid saved device list: 1":
    "acc-core SavedDevicesError Display; commands send ui_message() ([savedDevices.invalid] …) instead.",
  "the stored API key could not be decrypted (corrupted, or copied from another machine); save the key again":
    "acc-core secret/file.rs UNREADABLE, only sent inside ApiKeyError::Crypto's classified 'API key file store: …'.",
  "launch at startup is not supported on this platform":
    "acc-core startup.rs StartupError → set_startup_enabled; StartupCard shows its own Startup_Error_SetFailed, raw text only as detail.",
  "the startup registry entry could not be changed: 1":
    "acc-core startup.rs StartupError → get/set_startup_enabled; StartupCard shows its own Startup_Error_* sentence, raw text only as detail.",
  "Message too large: 1 bytes (max 1)":
    "acc-link LinkError; acc-xbee service.rs send_message drops it (`let Ok(plan) = … else return Ok(false)`).",
};

interface RustLiteral {
  file: string;
  line: number;
  literal: string;
  sample: string;
}

function rustFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return name === "tests" ? [] : rustFiles(full);
    return full.endsWith(".rs") ? [full] : [];
  });
}

/** Blanks every `#[cfg(test)]` item (a `;`-terminated item or a brace block), keeping line numbers. */
function blankTestCode(src: string): string {
  let out = "";
  let from = 0;
  for (;;) {
    const at = src.indexOf("#[cfg(test)]", from);
    if (at < 0) return out + src.slice(from);
    out += src.slice(from, at);
    const semi = src.indexOf(";", at);
    const brace = src.indexOf("{", at);
    let end: number;
    if (brace < 0 || (semi >= 0 && semi < brace)) {
      end = semi + 1;
    } else {
      let depth = 0;
      for (end = brace; end < src.length; end++) {
        if (src[end] === "{") depth++;
        else if (src[end] === "}" && --depth === 0) break;
      }
      end++;
    }
    out += src.slice(at, end).replace(/[^\n]/g, " ");
    from = end;
  }
}

const STR = String.raw`"((?:[^"\\]|\\.)*)"`;
const LITERAL = new RegExp(
  [
    String.raw`#\[error\(\s*${STR}`,
    String.raw`\bErr\(\s*${STR}`,
    String.raw`\bErr\(\s*format!\(\s*${STR}`,
    String.raw`\bconst\s+\w+\s*:\s*&(?:'static\s+)?str\s*=\s*${STR}`,
  ].join("|"),
  "g",
);

function unescapeRust(literal: string): string {
  return literal.replace(/\\\n\s*/g, "").replace(/\\(.)/g, (_m, c: string) => (c === "n" ? "\n" : c === "t" ? "\t" : c));
}

/** Fills `{…}` placeholders with `1` and folds `{{`/`}}` escapes, as `format!` would print them. */
function sampleOf(text: string): string {
  return text.replace(/\{\{|\}\}|\{[^{}]*\}/g, (m) => (m === "{{" ? "{" : m === "}}" ? "}" : "1"));
}

/** Two or more words with letters — skips paths, header names, file names and bare `{0}` passthroughs. */
function isMessageShaped(sample: string): boolean {
  return sample.split(/\s+/).filter((word) => /[A-Za-z]/.test(word)).length >= 2;
}

function collectRustLiterals(): RustLiteral[] {
  const files = [
    ...rustFiles(path.join(TAURI_DIR, "src/commands")),
    ...CRATES.flatMap((crate) => rustFiles(path.join(TAURI_DIR, "crates", crate, "src"))),
  ];
  return files.flatMap((file) => {
    const src = blankTestCode(readFileSync(file, "utf8"));
    return [...src.matchAll(LITERAL)].flatMap((m) => {
      const literal = (m[1] ?? m[2] ?? m[3] ?? m[4])!;
      const sample = sampleOf(unescapeRust(literal));
      if (!isMessageShaped(sample)) return [];
      const line = src.slice(0, m.index).split("\n").length;
      return [{ file: path.relative(TAURI_DIR, file), line, literal, sample }];
    });
  });
}

const literals = collectRustLiterals();

describe("describeBackendError — Rust error text drift guard", () => {
  it("finds the Rust error literals (the extractor still works)", () => {
    expect(literals.length).toBeGreaterThanOrEqual(40);
  });

  it("classifies every Rust error literal outside the allowlist", () => {
    const unknown = literals
      .filter(({ sample }) => !(sample in ALLOWLIST))
      .filter(({ sample }) => describeBackendError(sample).kind === "unknown")
      .map(({ file, line, literal }) => `${file}:${line} "${literal}"`);
    expect(unknown).toEqual([]);
  });

  it("keeps the allowlist honest: every entry is still in Rust and still unclassified", () => {
    const samples = new Set(literals.map(({ sample }) => sample));
    for (const [sample, reason] of Object.entries(ALLOWLIST)) {
      expect(reason.trim(), sample).not.toBe("");
      expect(samples.has(sample), `stale allowlist entry: ${JSON.stringify(sample)}`).toBe(true);
      expect(describeBackendError(sample).kind, sample).toBe("unknown");
    }
  });
});
