import { spawnSync } from "node:child_process";
import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * `scripts/release-tools/make-manifest.mjs`, the manifest writer of the tag and promote workflows, run as
 * the workflows run it (a child `node` process). The manifests it wrote for the TEST-ONLY fixtures in
 * `acc-update/tests/fixtures/tauri-signer/` were signed by the real `tauri signer` and are checked
 * by acc-update's parser and policy (`tests/tauri_signer_fixture.rs`); the golden tests here pin that
 * the script still writes exactly those bytes, so the two halves stay one chain.
 */

const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const REPO_DIR = path.resolve(APP_DIR, "..");
const SCRIPT = path.join(REPO_DIR, "scripts", "release-tools", "make-manifest.mjs");
const FIXTURES = path.join(APP_DIR, "src-tauri", "crates", "acc-update", "tests", "fixtures", "tauri-signer");
const fixture = (name: string) => path.join(FIXTURES, name);

function run(...args: string[]): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf-8" });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

function ok(...args: string[]): string {
  const result = run(...args);
  expect(result.stderr).toBe("");
  expect(result.status).toBe(0);
  return result.stdout;
}

function fails(pattern: RegExp, ...args: string[]) {
  const result = run(...args);
  expect(result.status).toBe(1);
  expect(result.stderr).toMatch(pattern);
}

function tempDir(): string {
  return mkdtempSync(path.join(tmpdir(), "acc-manifest-"));
}

const readJson = (file: string) => JSON.parse(readFileSync(file, "utf-8"));

describe("golden: the TEST-ONLY tauri-signer fixtures", () => {
  const keys = ["--keys-dir", fixture("keys")];

  it("release reproduces the stable 1.1.19 and the canary 1.1.20-rc.1 manifests byte for byte", () => {
    const dir = tempDir();
    for (const [tag, channel, pubDate, name] of [
      ["v1.1.19", "stable", "2026-11-10T02:00:00Z", "stable-1.1.19.json"],
      ["v1.1.20-rc.1", "canary", "2026-11-20T02:00:00Z", "canary.json"],
    ]) {
      const installer = fixture(`ACC_${tag.slice(1)}_x64-setup.exe`);
      ok("release", ...keys, "--tag", tag, "--version", tag.slice(1), "--channel", channel,
        "--installer", installer, "--signature", `${installer}.sig`, "--pub-date", pubDate,
        "--out", path.join(dir, name));
      expect(readFileSync(path.join(dir, name), "utf-8")).toBe(readFileSync(fixture(name), "utf-8"));
    }
  });

  it("promote reproduces the stable manifest (rollout 25, min_version, previous = replaced stable)", () => {
    const out = path.join(tempDir(), "stable.json");
    ok("promote", ...keys, "--source", fixture("canary.json"), "--source-sig", fixture("canary.json.sig"),
      "--version", "1.1.20-rc.1", "--channel", "stable", "--rollout", "25", "--min-version", "1.1.18",
      "--current", fixture("stable-1.1.19.json"), "--current-sig", fixture("stable-1.1.19.json.sig"),
      "--pub-date", "2026-11-21T02:00:00Z", "--out", out);
    expect(readFileSync(out, "utf-8")).toBe(readFileSync(fixture("stable.json"), "utf-8"));
  });

  it("verify accepts tauri signer's .sig as written and decoded, and nothing else", () => {
    const sig = readFileSync(fixture("canary.json.sig"), "utf-8");
    const dir = tempDir();
    writeFileSync(path.join(dir, "latest.json.minisig"), Buffer.from(sig.trim(), "base64"));
    for (const file of [fixture("canary.json.sig"), path.join(dir, "latest.json.minisig")]) {
      expect(ok("verify", ...keys, "--manifest", fixture("canary.json"), "--sig", file)).toBe(
        "key=E0EDF2519C1AAAF4\n",
      );
    }
    fails(/does not match/, "verify", ...keys, "--manifest", fixture("stable.json"), "--sig", fixture("canary.json.sig"));
    // The compiled-in (real) keys do not know the throwaway key.
    fails(/E0EDF2519C1AAAF4, which is not trusted/, "verify", "--manifest", fixture("canary.json"), "--sig", fixture("canary.json.sig"));
  });
});

describe("tag-info", () => {
  const conf = path.join(APP_DIR, "src-tauri", "tauri.conf.json");
  const pkg = path.join(APP_DIR, "package.json");
  const version: string = readJson(conf).version;

  it("maps a plain tag to stable and -rc / -canary to canary", () => {
    const info = (tag: string) => ok("tag-info", tag, "--conf", conf, "--package", pkg);
    expect(info(`v${version}`)).toBe(`version=${version}\nchannel=stable\n`);
    expect(info(`v${version}-rc.1`)).toBe(`version=${version}-rc.1\nchannel=canary\n`);
    expect(info(`v${version}-canary.2`)).toBe(`version=${version}-canary.2\nchannel=canary\n`);
  });

  it("refuses other prereleases, bad semver and a tag that is not the checked-in version", () => {
    const tagInfo = (tag: string) => ["tag-info", tag, "--conf", conf, "--package", pkg];
    fails(/must start with rc or canary/, ...tagInfo(`v${version}-beta.1`));
    fails(/is not semver/, ...tagInfo(`v${version}-rc.01`));
    fails(/is not v<major>/, ...tagInfo(version));
    fails(/is not v<major>/, ...tagInfo(`v${version}+build.1`));
    fails(/needs tauri.conf.json version/, ...tagInfo("v99.0.0"));
  });
});

describe("release-flags", () => {
  const flags = (content?: string) => {
    const file = path.join(tempDir(), "release-flags.json");
    if (content !== undefined) writeFileSync(file, content);
    return file;
  };
  const args = (file: string, version: string) => ["release-flags", "--flags", file, "--version", version];
  const forced = '{ "version": "1.1.20-rc.26", "force": true }';

  it("forces only the version the file names, and only with force true", () => {
    expect(ok(...args(flags(), "1.1.20-rc.26"))).toBe("force=false\n");
    expect(ok(...args(flags(forced), "1.1.20-rc.26"))).toBe("force=true\n");
    expect(ok(...args(flags(forced), "v1.1.20-rc.26"))).toBe("force=true\n");
    expect(ok(...args(flags(forced.replace("1.1.20", "v1.1.20")), "1.1.20-rc.26"))).toBe("force=true\n");
    expect(ok(...args(flags(forced.replace("true", "false")), "1.1.20-rc.26"))).toBe("force=false\n");
    expect(ok(...args(flags(forced), "1.1.20-rc.27"))).toBe("force=false\n");
    expect(ok(...args(flags(forced), "1.1.20"))).toBe("force=false\n");
  });

  it("fails on anything else, so a typo cannot ship silently", () => {
    for (const [content, pattern] of [
      ["", /is not JSON/],
      ['{ "version": "1.1.20-rc.26", "force": true, }', /is not JSON/],
      ["null", /must be a JSON object/],
      ["[]", /must be a JSON object/],
      ['{ "version": "1.1.20-rc.26", "force": "true" }', /"force" must be true or false/],
      ['{ "version": "1.1.20-rc.26" }', /"force" must be true or false/],
      ['{ "version": 26, "force": true }', /"version" must be a string/],
      ['{ "force": true }', /"version" must be a string/],
      ['{ "version": "rc.26", "force": true }', /is not semver/],
      ['{ "version": "1.1.20-rc.26", "force": true, "forced": true }', /unknown key\(s\): forced/],
    ] as const) {
      fails(pattern, ...args(flags(content), "1.1.20-rc.26"));
    }
  });
});

describe("endpoints", () => {
  it("are the fixed-tag channel releases the app compiles in", () => {
    const conf = readJson(path.join(APP_DIR, "src-tauri", "tauri.conf.json"));
    expect(JSON.parse(ok("endpoints", "stable"))).toEqual(conf.plugins.updater.endpoints);
    expect(JSON.parse(ok("endpoints", "canary"))).toEqual([
      "https://github.com/minimirror1/acc-releases/releases/download/canary/latest.json",
    ]);
    fails(/channel must be one of/, "endpoints", "nightly");
  });
});

/** An ephemeral minisign key, signing like `tauri signer sign` (prehashed `ED`). */
class TestKey {
  private readonly privateKey: KeyObject;
  private readonly id = randomBytes(8);
  readonly pubkey: string;

  constructor() {
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    this.privateKey = privateKey;
    const raw = publicKey.export({ format: "der", type: "spki" }).subarray(12);
    const pub = Buffer.concat([Buffer.from("Ed"), this.id, raw]).toString("base64");
    this.pubkey = Buffer.from(`untrusted comment: minisign public key\n${pub}\n`).toString("base64");
  }

  /** Tauri `.sig` encoding: base64 of the minisign text. */
  sign(data: Buffer | string, comment: string): string {
    const digest = createHash("blake2b512").update(data).digest();
    const signature = sign(null, digest, this.privateKey);
    const global = sign(null, Buffer.concat([signature, Buffer.from(comment)]), this.privateKey);
    const line = Buffer.concat([Buffer.from("ED"), this.id, signature]).toString("base64");
    const text = `untrusted comment: test\n${line}\ntrusted comment: ${comment}\n${global.toString("base64")}\n`;
    return Buffer.from(text).toString("base64");
  }
}

describe("release and promote rules", () => {
  function workspace() {
    const dir = tempDir();
    const key = new TestKey();
    mkdirSync(path.join(dir, "keys"));
    writeFileSync(path.join(dir, "keys", "test.key.pub"), key.pubkey);
    const file = (name: string) => path.join(dir, name);
    const keys = ["--keys-dir", file("keys")];

    /** A stand-in installer signed for `signedVersion`, plus its released manifest. */
    function release(version: string, channel: string, pubDate: string, extra: string[] = [], signedVersion = version) {
      const installer = file(`ACC_${version}_x64-setup.exe`);
      writeFileSync(installer, `installer ${version}`);
      writeFileSync(`${installer}.sig`, key.sign(`installer ${version}`, `timestamp:1\tfile:x\tversion:${signedVersion}`));
      return run("release", ...keys, "--tag", `v${version}`, "--version", version, "--channel", channel,
        "--installer", installer, "--signature", `${installer}.sig`, "--pub-date", pubDate,
        "--out", file(`${channel}-${version}.json`), ...extra);
    }

    function signManifest(name: string) {
      writeFileSync(file(`${name}.minisig`), key.sign(readFileSync(file(name)), "timestamp:1"));
      return [file(name), file(`${name}.minisig`)];
    }

    return { key, file, keys, release, signManifest };
  }

  it("takes previous from the current channel manifest, and that one's previous on a re-publish", () => {
    const w = workspace();
    expect(w.release("1.1.19", "stable", "2026-11-01T00:00:00Z").status).toBe(0);
    const [cur, curSig] = w.signManifest("stable-1.1.19.json");
    expect(w.release("1.1.20", "stable", "2026-11-02T00:00:00Z", ["--current", cur, "--current-sig", curSig]).status).toBe(0);
    const v20 = readJson(w.file("stable-1.1.20.json"));
    const v19 = readJson(cur);
    expect(v20.acc.previous).toEqual({
      version: "1.1.19",
      url: v19.platforms["windows-x86_64-nsis"].url,
      signature: v19.platforms["windows-x86_64-nsis"].signature,
    });
    expect(v20.acc).toMatchObject({ channel: "stable", force: false, kill_switch: false, rollout_percent: 100 });
    expect(v20.acc).not.toHaveProperty("min_version");

    // Pausing stable 1.1.20 (source = current = stable): rollout 0, previous stays 1.1.19.
    const [src, srcSig] = w.signManifest("stable-1.1.20.json");
    const out = w.file("paused.json");
    ok("promote", ...w.keys, "--source", src, "--source-sig", srcSig, "--version", "1.1.20",
      "--channel", "stable", "--rollout", "0", "--force", "--kill-switch",
      "--current", src, "--current-sig", srcSig, "--pub-date", "2026-11-03T00:00:00Z", "--out", out);
    const paused = readJson(out);
    expect(paused.acc).toMatchObject({ rollout_percent: 0, force: true, kill_switch: true });
    expect(paused.acc.previous).toEqual(v20.acc.previous);
    expect(paused.platforms).toEqual(v20.platforms);
    expect(paused.pub_date).toBe("2026-11-03T00:00:00Z");
  });

  it("forces a release only when --force is given", () => {
    const w = workspace();
    expect(w.release("1.1.20-rc.1", "canary", "2026-11-01T00:00:00Z").status).toBe(0);
    expect(readJson(w.file("canary-1.1.20-rc.1.json")).acc.force).toBe(false);
    expect(w.release("1.1.20-rc.2", "canary", "2026-11-02T00:00:00Z", ["--force"]).status).toBe(0);
    expect(readJson(w.file("canary-1.1.20-rc.2.json")).acc).toMatchObject({ force: true, kill_switch: false });
  });

  it("has no previous when the current manifest is not older", () => {
    const w = workspace();
    expect(w.release("1.1.21", "canary", "2026-11-01T00:00:00Z").status).toBe(0);
    const [cur, curSig] = w.signManifest("canary-1.1.21.json");
    expect(w.release("1.1.20", "canary", "2026-11-02T00:00:00Z", ["--current", cur, "--current-sig", curSig]).status).toBe(0);
    expect(readJson(w.file("canary-1.1.20.json")).acc).not.toHaveProperty("previous");
  });

  it("refuses an installer signed for another version, or by an unknown key", () => {
    const w = workspace();
    const wrong = w.release("1.1.20", "canary", "2026-11-01T00:00:00Z", [], "1.1.18");
    expect(wrong.status).toBe(1);
    expect(wrong.stderr).toMatch(/signature is for version 1.1.18, not 1.1.20/);

    const stranger = new TestKey();
    const installer = w.file("ACC_1.1.20_x64-setup.exe");
    writeFileSync(`${installer}.sig`, stranger.sign("installer 1.1.20", "version:1.1.20"));
    fails(/not trusted/, "release", ...w.keys, "--tag", "v1.1.20", "--version", "1.1.20", "--channel", "canary",
      "--installer", installer, "--signature", `${installer}.sig`, "--out", w.file("x.json"));
  });

  it("refuses an unsigned or tampered current manifest instead of dropping previous", () => {
    const w = workspace();
    expect(w.release("1.1.19", "stable", "2026-11-01T00:00:00Z").status).toBe(0);
    const [cur, curSig] = w.signManifest("stable-1.1.19.json");
    writeFileSync(cur, readFileSync(cur, "utf-8").replace("1.1.19", "1.1.18"));
    const tampered = w.release("1.1.20", "stable", "2026-11-02T00:00:00Z", ["--current", cur, "--current-sig", curSig]);
    expect(tampered.stderr).toMatch(/does not match/);
    const unsigned = w.release("1.1.20", "stable", "2026-11-02T00:00:00Z", ["--current", cur]);
    expect(unsigned.stderr).toMatch(/needs its signature/);
  });

  it("refuses a pub_date that would look like a replay, and bad promote inputs", () => {
    const w = workspace();
    expect(w.release("1.1.20", "canary", "2026-11-05T00:00:00Z").status).toBe(0);
    const [src, srcSig] = w.signManifest("canary-1.1.20.json");
    const promote = (...args: string[]) => [
      "promote", ...w.keys, "--source", src, "--source-sig", srcSig, "--channel", "stable",
      "--out", w.file("out.json"), ...args,
    ];
    const later = ["--pub-date", "2026-11-06T00:00:00Z"];
    fails(/must be newer than 2026-11-05T00:00:00Z/, ...promote("--version", "1.1.20", "--rollout", "100", "--pub-date", "2026-11-05T00:00:00Z"));
    fails(/source manifest is version 1.1.20, not 1.1.21/, ...promote("--version", "1.1.21", "--rollout", "100", ...later));
    fails(/outside 0..=100/, ...promote("--version", "1.1.20", "--rollout", "101", ...later));
    fails(/is not a whole number/, ...promote("--version", "1.1.20", "--rollout", "50%", ...later));
    fails(/min_version 1.1.21 is above 1.1.20/, ...promote("--version", "1.1.20", "--rollout", "100", "--min-version", "1.1.21", ...later));
    fails(/--rollout is required/, ...promote("--version", "1.1.20", ...later));

    ok(...promote("--version", "1.1.20", "--rollout", "10", ...later));
    expect(readJson(w.file("out.json")).acc).toMatchObject({
      channel: "stable",
      rollout_percent: 10,
      endpoints: ["https://github.com/minimirror1/acc-releases/releases/download/stable/latest.json"],
    });
  });
});
