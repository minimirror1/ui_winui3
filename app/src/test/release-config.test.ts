import { existsSync, readdirSync, readFileSync } from "node:fs";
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
  app?: { withGlobalTauri?: boolean };
  bundle: {
    targets: string[];
    createUpdaterArtifacts?: boolean | string;
    icon: string[];
    windows: { certificateThumbprint?: string; digestAlgorithm?: string };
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
      // The Windows build job signs the installer; only the Linux publish job holds the deploy key.
      "release.yml:build secrets.TAURI_SIGNING_PRIVATE_KEY,secrets.TAURI_SIGNING_PRIVATE_KEY_PASSWORD",
      "release.yml:publish secrets.ACC_RELEASES_DEPLOY_KEY,secrets.TAURI_SIGNING_PRIVATE_KEY,secrets.TAURI_SIGNING_PRIVATE_KEY_PASSWORD",
    ]);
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
