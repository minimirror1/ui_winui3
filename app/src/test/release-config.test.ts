import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * Packaging / signing / updater invariants for Phase 12 (`docs/release-process.md`).
 *
 * `tauri.conf.json` is the single version source and the only place the NSIS/MSI, code-signing
 * and updater settings live, and none of it is exercised by a build on this host (no Windows
 * toolchain). These are the cheap gates that would otherwise only fail on a release machine —
 * or, worse, ship: a missing icon, a dropped `createUpdaterArtifacts` (every client rejects the
 * unsigned artifact), an `http://` endpoint (hard error in release builds).
 *
 * Both JSON files are read from disk rather than imported so `resolveJsonModule` doesn't pull
 * them into the app bundle.
 */

const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const TAURI_DIR = path.join(APP_DIR, "src-tauri");

function readJson<T>(...segments: string[]): T {
  return JSON.parse(readFileSync(path.join(...segments), "utf-8")) as T;
}

interface TauriConf {
  version: string;
  build: { beforeBuildCommand?: string };
  app?: { withGlobalTauri?: boolean };
  bundle: {
    targets: string[];
    createUpdaterArtifacts?: boolean | string;
    icon: string[];
    externalBin?: string[];
    windows: {
      certificateThumbprint?: string;
      digestAlgorithm?: string;
      webviewInstallMode?: { type: string; silent?: boolean };
    };
  };
  plugins?: { updater?: { endpoints?: string[]; pubkey?: string } };
}

const conf = readJson<TauriConf>(TAURI_DIR, "tauri.conf.json");
const pkg = readJson<{ version: string }>(APP_DIR, "package.json");

/**
 * The endpoint list compiled into `acc-update` (`endpoints::DEFAULT_ENDPOINTS`), read from the Rust
 * source so the two lists cannot drift apart: the app asks the compiled-in list first, and
 * `tauri.conf.json` is what the plugin itself falls back to.
 */
function compiledEndpoints(name: "DEFAULT_ENDPOINTS" | "CANARY_ENDPOINTS"): string[] {
  const source = readFileSync(
    path.join(TAURI_DIR, "crates", "acc-update", "src", "endpoints.rs"),
    "utf-8",
  );
  const block = new RegExp(`pub const ${name}: &\\[&str\\] =\\s*&\\[([^\\]]*)\\];`).exec(source);
  if (!block) throw new Error(`${name} not found in acc-update/src/endpoints.rs`);
  return [...block[1].matchAll(/"([^"]+)"/g)].map((match) => match[1]);
}

const RELEASES = "https://github.com/minimirror1/acc-releases/releases/download";

/** The committed public key files `acc-update` compiles in (`include_str!`). */
function compiledPubkey(name: "primary" | "breakglass"): string {
  return readFileSync(
    path.join(TAURI_DIR, "crates", "acc-update", "keys", `${name}.key.pub`),
    "utf-8",
  );
}

/** Tauri `.key.pub` encoding (base64 of the minisign `.pub` text) -> the key id minisign prints. */
function keyId(tauriPubkey: string): string | undefined {
  return /minisign public key:? ([0-9A-F]{16})/.exec(
    Buffer.from(tauriPubkey, "base64").toString("utf-8"),
  )?.[1];
}

/** `AnimatronicsControlCenter.csproj` `PackageCertificateThumbprint` — carried over verbatim. */
const LEGACY_THUMBPRINT = "B0D36C34862565DF05AF6CE4C71430F702E36ADB";

describe("version single source", () => {
  it("is three-part semver, not the legacy four-part MSIX version", () => {
    expect(conf.version).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it("package.json tracks tauri.conf.json", () => {
    expect(pkg.version).toBe(conf.version);
  });
});

describe("bundle targets", () => {
  it("names the Windows installers explicitly instead of 'all'", () => {
    expect(conf.bundle.targets).toEqual(["nsis", "msi"]);
  });

  it("ships every icon the bundler is pointed at", () => {
    for (const icon of conf.bundle.icon) {
      expect(existsSync(path.join(TAURI_DIR, icon)), `${icon} is missing`).toBe(true);
    }
  });
});

describe("code signing", () => {
  it("keeps the legacy certificate thumbprint", () => {
    expect(conf.bundle.windows.certificateThumbprint).toBe(LEGACY_THUMBPRINT);
  });

  it("uses an uppercase 40-hex SHA1 thumbprint — signtool matches on that form", () => {
    expect(conf.bundle.windows.certificateThumbprint).toMatch(/^[0-9A-F]{40}$/);
  });

  it("signs with sha256, matching the WinUI package settings", () => {
    expect(conf.bundle.windows.digestAlgorithm).toBe("sha256");
  });
});

describe("updater", () => {
  const updater = conf.plugins?.updater;

  it("is configured", () => {
    expect(updater).toBeDefined();
  });

  it("declares a pubkey key — the plugin fails to initialize without one", () => {
    expect(updater).toHaveProperty("pubkey");
    expect(typeof updater?.pubkey).toBe("string");
  });

  it("holds the primary minisign public key, exactly as committed for acc-update", () => {
    expect(updater?.pubkey).toBe(compiledPubkey("primary"));
    expect(updater?.pubkey).toMatch(/^[A-Za-z0-9+/]+={0,2}$/);
    // Tauri's encoding: base64 of the `.pub` file, whose first line is the untrusted comment.
    expect(Buffer.from(updater?.pubkey ?? "", "base64").toString("utf-8")).toMatch(
      /^untrusted comment: .*\n[A-Za-z0-9+/]+={0,2}\s*$/,
    );
  });

  it("pins the key ids: primary (CI) and break-glass (offline) are different keys", () => {
    // Golden: a changed key here is a key rotation (docs/remote-update.md), never a drive-by edit.
    expect(keyId(updater?.pubkey ?? "")).toBe("6B48037F278A2CEF");
    expect(keyId(compiledPubkey("breakglass"))).toBe("65B137035F34AF13");
  });

  it("is switched on: a non-empty pubkey is what takes the app out of 'not configured'", () => {
    // `acc-update::config::evaluate` reports `notConfigured` for an empty or unparseable key.
    expect(updater?.pubkey?.trim()).toBe(updater?.pubkey);
    expect(updater?.pubkey?.length).toBeGreaterThan(0);
  });

  it("lists exactly the endpoints compiled into acc-update (DEFAULT_ENDPOINTS)", () => {
    const compiled = compiledEndpoints("DEFAULT_ENDPOINTS");
    expect(compiled.length).toBeGreaterThan(0);
    expect(updater?.endpoints).toEqual(compiled);
  });

  it("reads each channel from its fixed-tag release in acc-releases (golden)", () => {
    expect(compiledEndpoints("DEFAULT_ENDPOINTS")).toEqual([`${RELEASES}/stable/latest.json`]);
    expect(compiledEndpoints("CANARY_ENDPOINTS")).toEqual([`${RELEASES}/canary/latest.json`]);
  });

  it("enables the global Tauri object — recovery.html reaches Rust without the JS bundle", () => {
    expect(conf.app?.withGlobalTauri).toBe(true);
  });

  it("ships the static recovery page that safe mode opens", () => {
    expect(existsSync(path.join(APP_DIR, "public", "recovery.html"))).toBe(true);
  });

  it("only uses https endpoints — release builds reject anything else", () => {
    expect(updater?.endpoints?.length).toBeGreaterThan(0);
    for (const endpoint of updater?.endpoints ?? []) {
      expect(new URL(endpoint).protocol).toBe("https:");
    }
  });

  it("emits updater artifacts, without which every client rejects the download", () => {
    expect(conf.bundle.createUpdaterArtifacts).toBeTruthy();
  });
});

/**
 * Phase 5a: the launcher ships in the installer as a Tauri sidecar. tauri-build copies
 * `bundle.externalBin` at app compile time and fails if the file is missing, so the entry lives in
 * the Windows-only `tauri.windows.conf.json` (merged by Tauri for Windows targets) together with
 * the `beforeBuildCommand` that builds it; Linux builds and tests of the app crate never need it.
 */
describe("launcher sidecar and WebView2 (Phase 5a)", () => {
  const REPO_DIR = path.resolve(APP_DIR, "..");
  const windowsConf = readJson<Partial<TauriConf>>(TAURI_DIR, "tauri.windows.conf.json");
  const launcherSource = (file: string) =>
    readFileSync(path.join(TAURI_DIR, "crates", "acc-launcher", "src", file), "utf-8");
  const rustStr = (source: string, name: string) =>
    new RegExp(`pub const ${name}: &str = "([^"]+)";`).exec(source)?.[1];

  it("bundles the launcher and the UAC helper on Windows only", () => {
    expect(windowsConf.bundle?.externalBin).toEqual(["binaries/acc-launcher", "binaries/acc-elevate"]);
    expect(conf.bundle.externalBin).toBeUndefined();
  });

  it("installs it under the name the launcher's .old swap expects", () => {
    // Tauri strips `-<target-triple>` from the sidecar file name on install.
    const installed = `${path.basename(windowsConf.bundle?.externalBin?.[0] ?? "")}.exe`;
    expect(installed).toBe(rustStr(launcherSource("swap.rs"), "LAUNCHER_EXE_NAME"));
  });

  it("rebuilds the launcher inside every Windows `tauri build` (same env, same ACC_VERSION)", () => {
    expect(windowsConf.build?.beforeBuildCommand).toBe(
      `${conf.build.beforeBuildCommand} && pnpm build:launcher`,
    );
    const scripts = readJson<{ scripts: Record<string, string> }>(APP_DIR, "package.json").scripts;
    expect(scripts["build:launcher"]).toBe("node ../scripts/build-launcher.mjs");
  });

  it("keeps the built sidecar out of git", () => {
    expect(readFileSync(path.join(REPO_DIR, ".gitignore"), "utf-8")).toMatch(
      /^app\/src-tauri\/binaries\/$/m,
    );
  });

  it("embeds the WebView2 bootstrapper (offline-safe installer, file the launcher can reuse)", () => {
    expect(conf.bundle.windows.webviewInstallMode).toEqual({
      type: "embedBootstrapper",
      silent: true,
    });
    // The name Tauri's NSIS template gives the embedded bootstrapper.
    expect(rustStr(launcherSource("webview2.rs"), "BOOTSTRAPPER_NAME")).toBe(
      "MicrosoftEdgeWebview2Setup.exe",
    );
  });

  it("checks the bundled launcher's version in both Windows workflows", () => {
    const SIDECAR = "src-tauri/binaries/acc-launcher-x86_64-pc-windows-msvc.exe --version";
    for (const name of ["release.yml", "windows-build.yml"]) {
      const text = readFileSync(path.join(REPO_DIR, ".github", "workflows", name), "utf-8");
      expect(text, name).toContain(SIDECAR);
      expect(text, name).toContain('ACC_LAUNCHER_NO_UI: "1"');
      expect(text, name).toContain("src-tauri/binaries/acc-elevate-x86_64-pc-windows-msvc.exe --version");
    }
    const release = readFileSync(path.join(REPO_DIR, ".github", "workflows", "release.yml"), "utf-8");
    expect(release).toContain('$actual -ne "acc-launcher $env:ACC_VERSION"');
    // The `--config` overrides leave `build` alone: overriding it would drop the launcher step.
    expect(release).toContain(
      "@{ version = $env:ACC_VERSION; bundle = @{ windows = @{ certificateThumbprint = $null } } }",
    );
  });
});

/**
 * Phase 5b: `windows/hooks.nsh`, Tauri's NSIS hook macros. NSIS only compiles on the Windows CI
 * (`tauri build`), so these pin what the hooks must do; comments are stripped first so a
 * commented-out command does not count.
 */
describe("NSIS installer hooks (Phase 5b)", () => {
  const windowsConf = readJson<{ bundle?: { windows?: { nsis?: { installerHooks?: string } } } }>(
    TAURI_DIR,
    "tauri.windows.conf.json",
  );
  const hooksPath = windowsConf.bundle?.windows?.nsis?.installerHooks ?? "";
  const hooks = () =>
    readFileSync(path.join(TAURI_DIR, hooksPath), "utf-8")
      .split(/\r?\n/)
      .map((line) => line.replace(/(^|\s);.*$/, "").trimEnd())
      .filter((line) => line.trim() !== "")
      .join("\n");
  const macro = (name: string) => {
    const body = new RegExp(`^!macro ${name}\\n([\\s\\S]*?)^!macroend$`, "m").exec(hooks())?.[1];
    if (body === undefined) throw new Error(`!macro ${name} not found in ${hooksPath}`);
    return body;
  };
  const launcherSource = (file: string) =>
    readFileSync(path.join(TAURI_DIR, "crates", "acc-launcher", "src", file), "utf-8");
  const rustStr = (source: string, name: string) =>
    new RegExp(`pub const ${name}: &str = "([^"]+)";`).exec(source)?.[1];

  const TASK = '/TN "ACC Update Check"';
  // The three .lnk paths Tauri's installer.nsi creates (and its uninstaller checks).
  const SHORTCUTS = [
    "$SMPROGRAMS\\$AppStartMenuFolder\\${PRODUCTNAME}.lnk",
    "$SMPROGRAMS\\${PRODUCTNAME}.lnk",
    "$DESKTOP\\${PRODUCTNAME}.lnk",
  ];

  it("is wired in the Windows-only config and exists", () => {
    expect(hooksPath).toBe("windows/hooks.nsh");
    expect(conf.bundle.windows).not.toHaveProperty("nsis.installerHooks");
    expect(existsSync(path.join(TAURI_DIR, hooksPath))).toBe(true);
  });

  it("uses the launcher's file names and flag", () => {
    expect(rustStr(launcherSource("swap.rs"), "LAUNCHER_EXE_NAME")).toBe("acc-launcher.exe");
    expect(rustStr(launcherSource("args.rs"), "CHECK_ONLY_FLAG")).toBe("--check-only");
    expect(rustStr(launcherSource("webview2.rs"), "BOOTSTRAPPER_NAME")).toBe(
      "MicrosoftEdgeWebview2Setup.exe",
    );
  });

  it("PREINSTALL moves a running launcher aside instead of stopping it", () => {
    const body = macro("NSIS_HOOK_PREINSTALL");
    const del = body.indexOf('Delete "$INSTDIR\\acc-launcher.exe.old"');
    const rename = body.indexOf(
      'Rename "$INSTDIR\\acc-launcher.exe" "$INSTDIR\\acc-launcher.exe.old"',
    );
    expect(del).toBeGreaterThanOrEqual(0);
    expect(rename).toBeGreaterThan(del);
    expect(body).toContain('${If} ${FileExists} "$INSTDIR\\acc-launcher.exe"');
    expect(body).not.toMatch(/taskkill|nsExec/i);
  });

  it("POSTINSTALL points Tauri's shortcuts at the launcher and creates the hourly check task", () => {
    const body = macro("NSIS_HOOK_POSTINSTALL");
    expect(body).toContain('StrCpy $AccMainExe "$INSTDIR\\${MAINBINARYNAME}.exe"');
    for (const lnk of SHORTCUTS) expect(body).toContain(`"${lnk}"`);
    expect(body).toContain("Call AccRetargetShortcuts");
    expect(body).toContain(
      `nsExec::Exec '"$SYSDIR\\schtasks.exe" /Create /SC HOURLY /MO 4 ${TASK} /TR "\\"$INSTDIR\\acc-launcher.exe\\" --check-only" /F'`,
    );
    // Tauri's WebView2 section only extracts the embedded bootstrapper to $TEMP (not on /UPDATE).
    expect(body).toMatch(
      /!if "\$\{INSTALLWEBVIEW2MODE\}" == "embedBootstrapper"\n\s*File "\/oname=\$INSTDIR\\MicrosoftEdgeWebview2Setup\.exe" "\$\{WEBVIEW2BOOTSTRAPPERPATH\}"\n\s*!endif/,
    );
  });

  it("retargets only shortcuts that point at the main binary, keeping the app icon", () => {
    const body = macro("AccRetargetShortcut shortcut mainExe");
    expect(body).toContain('!insertmacro IsShortcutTarget "${shortcut}" "${mainExe}"');
    expect(body).toContain(`\${IShellLink::SetPath} $0 '(w "$INSTDIR\\acc-launcher.exe")'`);
    expect(body).toContain(`\${IShellLink::SetIconLocation} $0 '(w "\${mainExe}", i 0)'`);
    // Also after the finish page's desktop-shortcut box, which runs after POSTINSTALL.
    expect(hooks()).toMatch(/^Function \.onGUIEnd\n\s*Call AccRetargetShortcuts\nFunctionEnd$/m);
  });

  it("PREUNINSTALL stops the launcher, deletes the task and the launcher's extra files", () => {
    const body = macro("NSIS_HOOK_PREUNINSTALL");
    expect(body).toContain(`nsExec::Exec '"$SYSDIR\\taskkill.exe" /IM acc-launcher.exe /F'`);
    expect(body).toContain(`nsExec::Exec '"$SYSDIR\\schtasks.exe" /Delete ${TASK} /F'`);
    // Not while an installer updates in place (the launcher may be waiting on it).
    expect(body.indexOf("${If} $UpdateMode <> 1")).toBeLessThan(body.indexOf("taskkill"));
    for (const file of [
      "acc-launcher.exe.old",
      "acc-launcher.exe.bad",
      "MicrosoftEdgeWebview2Setup.exe",
    ]) {
      expect(body).toContain(`Delete "$INSTDIR\\${file}"`);
    }
  });

  it("POSTUNINSTALL removes the launcher shortcuts Tauri's uninstaller does not know", () => {
    const body = macro("NSIS_HOOK_POSTUNINSTALL");
    for (const lnk of SHORTCUTS) expect(body).toContain(`!insertmacro AccDeleteShortcut "${lnk}"`);
    expect(macro("AccDeleteShortcut shortcut")).toContain(
      '!insertmacro IsShortcutTarget "${shortcut}" "$INSTDIR\\acc-launcher.exe"',
    );
  });

  it("POSTUNINSTALL removes the launch-at-startup Run value, but not on /UPDATE", () => {
    const body = macro("NSIS_HOOK_POSTUNINSTALL");
    const coreSource = readFileSync(path.join(TAURI_DIR, "crates", "acc-core", "src", "startup.rs"), "utf-8");
    const name = rustStr(coreSource, "RUN_VALUE_NAME");
    expect(name).toBe("AnimatronicsControlCenter");
    const del = body.indexOf(
      `DeleteRegValue HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Run" "${name}"`,
    );
    expect(del).toBeGreaterThan(body.indexOf("${If} $UpdateMode <> 1"));
    expect(del).toBeLessThan(body.indexOf("${EndIf}", del));
    expect(body.indexOf("${EndIf}", del)).toBe(body.lastIndexOf("${EndIf}"));
  });
});

/** `scripts/build-launcher.mjs` against fake `cargo` / `rustc` (no real build). */
describe.skipIf(process.platform === "win32")("build-launcher.mjs", () => {
  const SCRIPT = path.resolve(APP_DIR, "..", "scripts", "build-launcher.mjs");

  function fakeTool(dir: string, name: string, body: string): string {
    const file = path.join(dir, name);
    writeFileSync(file, `#!/usr/bin/env node\n${body}\n`);
    chmodSync(file, 0o755);
    return file;
  }

  function run(env: Record<string, string>, cargoExit = 0) {
    const dir = mkdtempSync(path.join(tmpdir(), "acc-build-launcher-"));
    const rustc = fakeTool(dir, "rustc", 'console.log("rustc 1.0.0\\nhost: x86_64-pc-windows-msvc");');
    const cargo = fakeTool(
      dir,
      "cargo",
      `const fs = require("node:fs");
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(path.join(dir, "args.jsonl"))}, JSON.stringify(args) + "\\n");
const name = args[args.indexOf("--bin") + 1];
const executable = ${JSON.stringify(dir)} + "/" + name;
fs.writeFileSync(executable, "BUILT " + name);
console.log("   Compiling noise");
console.log(JSON.stringify({ reason: "compiler-artifact", target: { name: "acc-update" }, executable: null }));
console.log(JSON.stringify({ reason: "compiler-artifact", target: { name }, executable }));
process.exit(${cargoExit});`,
    );
    const out = path.join(dir, "binaries");
    const base = { ...process.env };
    delete base.TAURI_ENV_TARGET_TRIPLE;
    const result = spawnSync(process.execPath, [SCRIPT, "--out-dir", out], {
      encoding: "utf-8",
      env: { ...base, CARGO: cargo, RUSTC: rustc, ...env },
    });
    const builds = readFileSync(path.join(dir, "args.jsonl"), "utf-8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as string[]);
    return { result, builds, out };
  }

  it("copies the release builds to binaries/<name>-<host triple>.exe", () => {
    const { result, builds, out } = run({});
    expect(result.status, result.stderr).toBe(0);
    expect(builds.map((args) => args.slice(0, 6))).toEqual([
      ["build", "--release", "-p", "acc-launcher", "--bin", "acc-launcher"],
      ["build", "--release", "-p", "acc-winperm", "--bin", "acc-elevate"],
    ]);
    expect(builds.flat()).not.toContain("--target");
    for (const name of ["acc-launcher", "acc-elevate"]) {
      const dest = path.join(out, `${name}-x86_64-pc-windows-msvc.exe`);
      expect(readFileSync(dest, "utf-8")).toBe(`BUILT ${name}`);
    }
  });

  it("follows the Tauri CLI's target triple (cross build, no .exe off Windows)", () => {
    const { result, builds, out } = run({ TAURI_ENV_TARGET_TRIPLE: "aarch64-pc-windows-msvc" });
    expect(result.status, result.stderr).toBe(0);
    for (const args of builds) {
      expect(args.slice(-2)).toEqual(["--target", "aarch64-pc-windows-msvc"]);
    }
    expect(existsSync(path.join(out, "acc-launcher-aarch64-pc-windows-msvc.exe"))).toBe(true);

    const linux = run({ TAURI_ENV_TARGET_TRIPLE: "x86_64-unknown-linux-gnu" });
    expect(linux.result.status, linux.result.stderr).toBe(0);
    expect(existsSync(path.join(linux.out, "acc-launcher-x86_64-unknown-linux-gnu"))).toBe(true);
  });

  it("fails without copying when cargo fails", () => {
    const { result, out } = run({}, 101);
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/build-launcher: .*failed \(exit 101\)/);
    expect(existsSync(out)).toBe(false);
  });
});

describe("release workflows", () => {
  const REPO_DIR = path.resolve(APP_DIR, "..");
  const workflow = (name: string) =>
    readFileSync(path.join(REPO_DIR, ".github", "workflows", name), "utf-8");
  const WORKFLOWS = readdirSync(path.join(REPO_DIR, ".github", "workflows")).filter((name) =>
    name.endsWith(".yml"),
  );
  const SECRET = /secrets\.(TAURI_SIGNING_PRIVATE_KEY(_PASSWORD)?|ACC_RELEASES_DEPLOY_KEY)\b/g;
  const TAG_GUARD = "if: startsWith(github.ref, 'refs/tags/v')";
  const DEFAULT_BRANCH_GUARD =
    "if: github.ref == format('refs/heads/{0}', github.event.repository.default_branch)";

  /** `jobs:` split into `name -> text` by the two-space job keys (plain text, no YAML parser). */
  function jobs(text: string): Map<string, string> {
    const body = text.slice(text.indexOf("\njobs:\n") + 7);
    const parts = body.split(/^ {2}([A-Za-z0-9_-]+):\s*$/m);
    const result = new Map<string, string>();
    for (let i = 1; i < parts.length; i += 2) result.set(parts[i], parts[i + 1]);
    return result;
  }

  it("names signing secrets only inside tag- or default-branch-guarded release jobs", () => {
    const users: string[] = [];
    for (const name of WORKFLOWS) {
      const text = workflow(name);
      // Secrets outside `jobs:` (workflow-level env) would reach every job.
      expect(text.slice(0, text.indexOf("\njobs:\n")).match(SECRET), name).toBeNull();
      for (const [job, body] of jobs(text)) {
        const secrets = [...new Set(body.match(SECRET))].sort();
        if (!secrets.length) continue;
        users.push(`${name}:${job} ${secrets.join(",")}`);
        const guard = name === "promote.yml" ? DEFAULT_BRANCH_GUARD : TAG_GUARD;
        expect(body, `${name}:${job}`).toContain(guard);
      }
    }
    expect(users).toEqual([
      "promote.yml:promote secrets.ACC_RELEASES_DEPLOY_KEY,secrets.TAURI_SIGNING_PRIVATE_KEY,secrets.TAURI_SIGNING_PRIVATE_KEY_PASSWORD",
      // One Windows job builds, signs and relays (no artifact hand-off to a second job).
      "release.yml:build secrets.ACC_RELEASES_DEPLOY_KEY,secrets.TAURI_SIGNING_PRIVATE_KEY,secrets.TAURI_SIGNING_PRIVATE_KEY_PASSWORD",
    ]);
  });

  it("releases in one job without Actions artifacts (the artifact storage quota failed rc.13)", () => {
    const release = workflow("release.yml");
    expect([...jobs(release).keys()]).toEqual(["build"]);
    expect(release).not.toMatch(/upload-artifact|download-artifact/);
    expect(release).not.toContain("needs.");
  });

  it("runs every release-tools script at the repo root in bash, with secrets per step", () => {
    const steps = jobs(workflow("release.yml"))
      .get("build")!
      .split(/^ {6}- name: /m)
      .slice(1);
    const step = (name: string) => {
      const found = steps.find((text) => text.startsWith(`${name}\n`));
      if (!found) throw new Error(`step ${name} not found`);
      return found;
    };
    const scripted = steps.filter((text) => text.includes("scripts/release-tools/"));
    expect(scripted.length).toBe(6); // tag info, flags, fetch, write, sign, relay
    for (const text of scripted) {
      expect(text).toContain("working-directory: .\n");
      expect(text).toContain("shell: bash\n");
    }
    for (const text of steps) {
      const secrets = [...new Set(text.match(SECRET))].sort().join(",");
      if (text.startsWith("Relay to acc-releases\n")) {
        expect(secrets).toBe("secrets.ACC_RELEASES_DEPLOY_KEY");
      } else if (/^(Build signed NSIS installer|Sign latest\.json)\n/.test(text)) {
        expect(secrets).toBe(
          "secrets.TAURI_SIGNING_PRIVATE_KEY,secrets.TAURI_SIGNING_PRIVATE_KEY_PASSWORD",
        );
      } else {
        expect(secrets, text.split("\n")[0]).toBe("");
      }
    }
    expect(step("Stage installer")).toContain(
      'cp -R "$RUNNER_TEMP/release"/. "$RUNNER_TEMP/stage/release/"',
    );
  });

  it("checks the release-tools shell scripts out with LF on the Windows runner", () => {
    const attributes = readFileSync(path.join(REPO_DIR, ".gitattributes"), "utf-8");
    expect(attributes).toMatch(/^scripts\/release-tools\/\*\.sh text eol=lf$/m);
  });

  it("runs the signed release on v* tags only, and promote by hand only", () => {
    expect(workflow("release.yml")).toMatch(/^on:\n {2}push:\n {4}tags:\n {6}- "v\*"\n\n/m);
    expect(workflow("promote.yml")).toMatch(/^on:\n {2}workflow_dispatch:\n/m);
  });

  it("keeps updater artifacts on for the tag build (never overridden off there)", () => {
    expect(conf.bundle.createUpdaterArtifacts).toBe(true);
    const release = workflow("release.yml");
    expect(release).not.toMatch(/createUpdaterArtifacts"?\s*[:=]\s*\$?false/i);
    expect(release).not.toContain("--no-sign");
    expect(release).toContain("pnpm tauri build --ci --bundles nsis --config $config");
  });

  it("leaves the branch build unsigned and without tags", () => {
    const branchBuild = workflow("windows-build.yml");
    expect(branchBuild.match(SECRET)).toBeNull();
    expect(branchBuild).not.toMatch(/^ {4}tags:/m);
    expect(branchBuild).toContain('{"bundle":{"createUpdaterArtifacts":false}}');
    expect(branchBuild).toContain("--no-sign");
  });

  it("never turns on shell tracing where secrets are in the environment", () => {
    const scripts = readdirSync(path.join(REPO_DIR, "scripts", "release-tools")).map((name) =>
      readFileSync(path.join(REPO_DIR, "scripts", "release-tools", name), "utf-8"),
    );
    for (const text of [...WORKFLOWS.map(workflow), ...scripts]) {
      expect(text).not.toMatch(/set -[a-wyz]*x|set -o xtrace|Set-PSDebug/);
    }
  });

  it("keeps the acc-releases relay workflow for the fixed channel tags", () => {
    const relay = readFileSync(
      path.join(REPO_DIR, "release-relay", "acc-releases", ".github", "workflows", "publish.yml"),
      "utf-8",
    );
    expect(relay).toMatch(/branches:\n {6}- "publish\/\*\*"/);
    expect(relay).toContain("permissions:\n  contents: write");
    expect(relay).toContain(
      'gh release upload "$CHANNEL" channel/latest.json channel/latest.json.minisig --clobber',
    );
    expect(relay).toContain('git push origin --delete "$GITHUB_REF_NAME"');
  });
});
