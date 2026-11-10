import { existsSync, readFileSync } from "node:fs";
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
function compiledDefaultEndpoints(): string[] {
  const source = readFileSync(
    path.join(TAURI_DIR, "crates", "acc-update", "src", "endpoints.rs"),
    "utf-8",
  );
  const block = /pub const DEFAULT_ENDPOINTS: &\[&str\] =\s*&\[([^\]]*)\];/.exec(source);
  if (!block) throw new Error("DEFAULT_ENDPOINTS not found in acc-update/src/endpoints.rs");
  return [...block[1].matchAll(/"([^"]+)"/g)].map((match) => match[1]);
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

  it("holds a decodable minisign public key once one is filled in", () => {
    // Still a placeholder on this branch; the assertion starts biting the moment a key lands.
    if (updater?.pubkey) {
      expect(updater.pubkey).toMatch(/^[A-Za-z0-9+/]+={0,2}$/);
      // Tauri's encoding: base64 of the `.pub` file, whose first line is the untrusted comment.
      expect(Buffer.from(updater.pubkey, "base64").toString("utf-8")).toMatch(
        /^untrusted comment: .*\n[A-Za-z0-9+/]+={0,2}\s*$/,
      );
    }
  });

  it("is a placeholder only while the pubkey is empty — the app then reports 'not configured'", () => {
    // `acc-update::config::evaluate` turns an empty or unparseable key into `notConfigured`
    // instead of an error; shipping a half-filled key would silently disable updates the same way.
    expect(typeof updater?.pubkey).toBe("string");
    expect(updater?.pubkey?.trim()).toBe(updater?.pubkey);
  });

  it("lists exactly the endpoints compiled into acc-update (DEFAULT_ENDPOINTS)", () => {
    const compiled = compiledDefaultEndpoints();
    expect(compiled.length).toBeGreaterThan(0);
    expect(updater?.endpoints).toEqual(compiled);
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
