#!/usr/bin/env node
// Builds the launcher sidecar and copies it to where Tauri's `bundle.externalBin`
// (`app/src-tauri/tauri.windows.conf.json`, `binaries/acc-launcher`) looks for it:
// `app/src-tauri/binaries/acc-launcher-<target-triple>[.exe]`. tauri-build copies that file next to
// the app at compile time (triple stripped: `acc-launcher.exe`), so on Windows the app crate does
// not build without it.
//
//   node scripts/build-launcher.mjs [--out-dir <dir>]     (`pnpm build:launcher` in app/)
//
// Windows `pnpm tauri build` runs it from `beforeBuildCommand`, so the launcher is rebuilt for
// every installer in the same environment as the app (it compiles `ACC_VERSION` in, see
// acc-launcher/build.rs). Env: `TAURI_ENV_TARGET_TRIPLE` (set by the Tauri CLI) picks the target,
// else the host; `CARGO` / `RUSTC` override the tools.

import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const TAURI_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../app/src-tauri");
const NAME = "acc-launcher";

function fail(message) {
  console.error(`build-launcher: ${message}`);
  process.exit(1);
}

function hostTriple() {
  const rustc = process.env.RUSTC || "rustc";
  const result = spawnSync(rustc, ["-vV"], { encoding: "utf-8" });
  const host = /^host: (\S+)$/m.exec(result.stdout ?? "")?.[1];
  if (result.status !== 0 || !host) fail(`cannot read the host triple from \`${rustc} -vV\``);
  return host;
}

const { values } = parseArgs({ options: { "out-dir": { type: "string" } } });
const outDir = path.resolve(values["out-dir"] ?? path.join(TAURI_DIR, "binaries"));
const host = hostTriple();
const triple = process.env.TAURI_ENV_TARGET_TRIPLE || host;

const cargo = process.env.CARGO || "cargo";
const args = ["build", "--release", "-p", NAME, "--bin", NAME, "--message-format=json-render-diagnostics"];
// Only cross builds get `--target`: it moves the output to target/<triple>/ and a second cache.
if (triple !== host) args.push("--target", triple);
const build = spawnSync(cargo, args, {
  cwd: TAURI_DIR,
  encoding: "utf-8",
  maxBuffer: 256 * 1024 * 1024,
  stdio: ["ignore", "pipe", "inherit"],
});
if (build.status !== 0) fail(`\`${cargo} ${args.join(" ")}\` failed (${build.error ?? `exit ${build.status}`})`);

let executable;
for (const line of build.stdout.split("\n")) {
  if (!line.startsWith("{")) continue;
  const message = JSON.parse(line);
  if (message.reason === "compiler-artifact" && message.target?.name === NAME && message.executable) {
    executable = message.executable;
  }
}
if (!executable) fail(`cargo reported no \`${NAME}\` executable`);

// tauri-utils `external_binaries`: `<path>-<triple>`, plus `.exe` for Windows targets.
const dest = path.join(outDir, `${NAME}-${triple}${triple.includes("windows") ? ".exe" : ""}`);
mkdirSync(outDir, { recursive: true });
copyFileSync(executable, dest);
console.log(`build-launcher: ${dest}`);
