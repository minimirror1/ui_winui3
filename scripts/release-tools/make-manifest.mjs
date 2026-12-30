#!/usr/bin/env node
// Release manifests for the ACC self-updater. Node stdlib only; no network (the workflows fetch).
//
//   tag-info  <tag> --conf <tauri.conf.json> --package <package.json>
//             Prints `version=` / `channel=` lines for $GITHUB_OUTPUT. `vX.Y.Z` is stable,
//             `vX.Y.Z-rc…` / `vX.Y.Z-canary…` is canary; X.Y.Z must equal the checked-in version.
//   release   --tag --version --channel --installer <exe> --signature <exe.sig>
//             [--current <latest.json> --current-sig <minisig>] [--pub-date] [--notes] [--force] --out <file>
//             The manifest for a freshly built installer (whose .sig is verified first).
//   release-flags --flags <release-flags.json> --version <version>
//             Prints `force=true|false` for $GITHUB_OUTPUT: true only if the file says so for
//             exactly this version. A missing file is false; a malformed one fails.
//   promote   --source <latest.json> --source-sig <minisig> --version --channel --rollout <0-100>
//             [--force] [--min-version] [--kill-switch]
//             [--current <latest.json> --current-sig <minisig>] [--pub-date] --out <file>
//             Re-targets a published manifest (canary -> stable, or a stable re-rollout).
//   verify    --manifest <file> --sig <minisig>     Prints `key=<id>` or fails.
//   endpoints <channel>                             Prints the channel's endpoint list (JSON).
//
// Every command that reads a manifest verifies its minisign signature against the compiled-in keys
// (`--keys-dir`, default app/src-tauri/crates/acc-update/keys). `acc.previous` is taken from the
// verified current manifest of the target channel. See docs/remote-update.md.

import { createHash, createPublicKey, verify as ed25519Verify } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_KEYS_DIR = path.resolve(HERE, "../../app/src-tauri/crates/acc-update/keys");

/** Public, releases-only repository; must match `acc-update` `endpoints.rs`. */
const RELEASES = "https://github.com/minimirror1/acc-releases/releases";
const CHANNELS = ["stable", "canary"];
/** NSIS only: an MSI install must not be handed an NSIS installer (acc-update looks this key up first). */
const PLATFORM = "windows-x86_64-nsis";
const ACC_SCHEMA = 1;

class UsageError extends Error {}

function fail(message) {
  throw new UsageError(message);
}

// --- versions ---------------------------------------------------------------------------------

const SEMVER =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;

function parseVersion(text, field) {
  const match = SEMVER.exec(String(text ?? "").replace(/^v/, ""));
  const pre = match?.[4] ? match[4].split(".") : [];
  if (!match || pre.some((id) => /^0\d+$/.test(id))) fail(`${field} ${JSON.stringify(text)} is not semver`);
  return { core: match.slice(1, 4).map(Number), pre };
}

/** Semver precedence: negative, zero or positive. */
function compareVersions(a, b) {
  const x = parseVersion(a, "version");
  const y = parseVersion(b, "version");
  for (let i = 0; i < 3; i++) if (x.core[i] !== y.core[i]) return x.core[i] - y.core[i];
  if (!x.pre.length || !y.pre.length) return y.pre.length - x.pre.length;
  for (let i = 0; i < Math.min(x.pre.length, y.pre.length); i++) {
    const [p, q] = [x.pre[i], y.pre[i]];
    if (p === q) continue;
    const [pn, qn] = [/^\d+$/.test(p), /^\d+$/.test(q)];
    if (pn && qn) return Number(p) - Number(q);
    if (pn !== qn) return pn ? -1 : 1;
    return p < q ? -1 : 1;
  }
  return x.pre.length - y.pre.length;
}

export function tagInfo(tag, confVersion, packageVersion) {
  const match = /^v(\d+\.\d+\.\d+)(?:-(.+))?$/.exec(tag);
  if (!match) fail(`tag ${JSON.stringify(tag)} is not v<major>.<minor>.<patch>[-rc…|-canary…]`);
  const [, core, pre] = match;
  const version = tag.slice(1);
  parseVersion(version, "tag version");
  if (pre && !/^(rc|canary)/.test(pre)) fail(`prerelease ${JSON.stringify(pre)} must start with rc or canary`);
  for (const [name, value] of [["tauri.conf.json", confVersion], ["package.json", packageVersion]]) {
    if (value !== core) fail(`tag ${tag} needs ${name} version ${core}, found ${value}`);
  }
  return { version, channel: pre ? "canary" : "stable" };
}

// --- minisign ---------------------------------------------------------------------------------

const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

/** A minisign file's text, given either the text or Tauri's base64 of it. */
function minisignText(raw) {
  const text = raw.toString("utf-8").trim();
  if (text.startsWith("untrusted comment:")) return text;
  const decoded = Buffer.from(text, "base64").toString("utf-8");
  if (!decoded.startsWith("untrusted comment:")) fail("not a minisign file (raw or base64)");
  return decoded;
}

/** Uppercase hex of the id bytes reversed, as minisign prints it. */
function keyIdText(id) {
  return Buffer.from(id).reverse().toString("hex").toUpperCase();
}

function parsePublicKey(raw) {
  const bin = Buffer.from(minisignText(raw).split("\n")[1].trim(), "base64");
  if (bin.length !== 42 || bin.toString("latin1", 0, 2) !== "Ed") fail("not a minisign public key");
  const key = createPublicKey({
    key: Buffer.concat([ED25519_SPKI_PREFIX, bin.subarray(10)]),
    format: "der",
    type: "spki",
  });
  return { id: keyIdText(bin.subarray(2, 10)), key };
}

export function loadKeys(dir = DEFAULT_KEYS_DIR) {
  const keys = readdirSync(dir)
    .filter((name) => name.endsWith(".key.pub"))
    .sort()
    .map((name) => parsePublicKey(readFileSync(path.join(dir, name))));
  if (!keys.length) fail(`no *.key.pub in ${dir}`);
  return keys;
}

/** Verifies `data` against a minisign signature (raw or Tauri base64). Returns key id and trusted comment. */
export function verifySignature(data, sigRaw, keys) {
  const lines = minisignText(sigRaw).split("\n").map((line) => line.trim());
  const bin = Buffer.from(lines[1] ?? "", "base64");
  const comment = lines[2]?.startsWith("trusted comment: ") ? lines[2].slice(17) : undefined;
  const global = Buffer.from(lines[3] ?? "", "base64");
  if (bin.length !== 74 || comment === undefined || global.length !== 64) fail("malformed minisign signature");
  const algorithm = bin.toString("latin1", 0, 2);
  if (algorithm !== "Ed" && algorithm !== "ED") fail(`unknown signature algorithm ${algorithm}`);
  const id = keyIdText(bin.subarray(2, 10));
  const trusted = keys.find((key) => key.id === id);
  if (!trusted) fail(`signed by key ${id}, which is not trusted`);
  const signature = bin.subarray(10);
  const message = algorithm === "ED" ? createHash("blake2b512").update(data).digest() : data;
  const ok =
    ed25519Verify(null, message, trusted.key, signature) &&
    ed25519Verify(null, Buffer.concat([signature, Buffer.from(comment, "utf-8")]), trusted.key, global);
  if (!ok) fail(`signature from key ${id} does not match`);
  return { keyId: id, trustedComment: comment };
}

function readSignedManifest(file, sigFile, keys) {
  const bytes = readFileSync(file);
  if (!sigFile) fail(`${file} needs its signature`);
  verifySignature(bytes, readFileSync(sigFile), keys);
  return JSON.parse(bytes.toString("utf-8").replace(/^﻿/, ""));
}

// --- manifests --------------------------------------------------------------------------------

export function channelEndpoints(channel) {
  if (!CHANNELS.includes(channel)) fail(`channel must be one of ${CHANNELS.join(", ")}`);
  return [`${RELEASES}/download/${channel}/latest.json`];
}

/** The release the new manifest falls back to: the current one if older, else its own previous. */
function pickPrevious(current, version) {
  if (!current) return undefined;
  const entry = current.platforms?.[PLATFORM];
  if (entry && compareVersions(current.version, version) < 0) {
    return { version: current.version, url: entry.url, signature: entry.signature };
  }
  const previous = current.acc?.previous;
  return previous && compareVersions(previous.version, version) < 0 ? previous : undefined;
}

function nowRfc3339() {
  return new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
}

/** Anti-replay: clients drop a manifest older than one they accepted, so time must move forward. */
function checkNewer(pubDate, ...older) {
  for (const manifest of older.filter(Boolean)) {
    if (!(Date.parse(pubDate) > Date.parse(manifest.pub_date))) {
      fail(`pub_date ${pubDate} must be newer than ${manifest.pub_date} (version ${manifest.version})`);
    }
  }
}

function manifest({ version, notes, pubDate, platforms, channel, minVersion, force, killSwitch, rollout, previous }) {
  if (Number.isNaN(Date.parse(pubDate))) fail(`pub_date ${pubDate} is not a date`);
  if (!Number.isInteger(rollout) || rollout < 0 || rollout > 100) fail(`rollout ${rollout} is outside 0..=100`);
  if (minVersion && compareVersions(minVersion, version) > 0) fail(`min_version ${minVersion} is above ${version}`);
  return {
    version,
    notes,
    pub_date: pubDate,
    platforms,
    acc: {
      schema: ACC_SCHEMA,
      channel,
      ...(minVersion ? { min_version: minVersion } : {}),
      force,
      kill_switch: killSwitch,
      rollout_percent: rollout,
      ...(previous ? { previous } : {}),
      endpoints: channelEndpoints(channel),
    },
  };
}

export function releaseManifest({ tag, version, channel, installer, signature, current, pubDate, notes, force = false, keys }) {
  if (tag !== `v${version}`) fail(`tag ${tag} does not match version ${version}`);
  const { trustedComment } = verifySignature(readFileSync(installer), signature, keys);
  const signed = /(?:^|\t)version:([^\t]+)/.exec(trustedComment)?.[1];
  if (signed !== version) fail(`installer signature is for version ${signed}, not ${version}`);
  checkNewer(pubDate, current);
  const url = `${RELEASES}/download/${tag}/${encodeURIComponent(path.basename(installer))}`;
  return manifest({
    version,
    notes: notes ?? `ACC ${version}`,
    pubDate,
    platforms: { [PLATFORM]: { signature: signature.toString("utf-8").trim(), url } },
    channel,
    force,
    killSwitch: false,
    rollout: 100,
    previous: pickPrevious(current, version),
  });
}

export function promoteManifest({ source, version, channel, rollout, force, minVersion, killSwitch, current, pubDate }) {
  if (source.version !== version) fail(`source manifest is version ${source.version}, not ${version}`);
  if (!source.platforms?.[PLATFORM]) fail(`source manifest has no ${PLATFORM} entry`);
  checkNewer(pubDate, source, current);
  return manifest({
    version,
    notes: source.notes,
    pubDate,
    platforms: source.platforms,
    channel,
    minVersion,
    force,
    killSwitch,
    rollout,
    previous: pickPrevious(current, version),
  });
}

/**
 * `release-flags.json`, the committed opt-in to publish one version with `acc.force`. No file, or a
 * file for another version, means not forced; anything else that is not the exact shape fails.
 */
export function releaseForced(file, version) {
  parseVersion(version, "version");
  let text;
  try {
    text = readFileSync(file, "utf-8");
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
  let flags;
  try {
    flags = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch (error) {
    fail(`${file} is not JSON: ${error.message}`);
  }
  if (typeof flags !== "object" || flags === null || Array.isArray(flags)) fail(`${file} must be a JSON object`);
  const unknown = Object.keys(flags).filter((key) => key !== "version" && key !== "force");
  if (unknown.length) fail(`${file} has unknown key(s): ${unknown.join(", ")}`);
  if (typeof flags.version !== "string") fail(`${file}: "version" must be a string`);
  if (typeof flags.force !== "boolean") fail(`${file}: "force" must be true or false`);
  parseVersion(flags.version, `${file} version`);
  return flags.force && flags.version.replace(/^v/, "") === version.replace(/^v/, "");
}

// --- CLI --------------------------------------------------------------------------------------

function writeManifest(file, value) {
  mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

function required(values, ...names) {
  for (const name of names) if (values[name] === undefined || values[name] === "") fail(`--${name} is required`);
}

function rollout(text) {
  if (!/^\d+$/.test(String(text))) fail(`--rollout ${JSON.stringify(text)} is not a whole number`);
  return Number(text);
}

const OPTIONS = {
  conf: { type: "string" },
  package: { type: "string" },
  tag: { type: "string" },
  version: { type: "string" },
  channel: { type: "string" },
  installer: { type: "string" },
  signature: { type: "string" },
  source: { type: "string" },
  "source-sig": { type: "string" },
  current: { type: "string" },
  "current-sig": { type: "string" },
  manifest: { type: "string" },
  sig: { type: "string" },
  rollout: { type: "string" },
  force: { type: "boolean", default: false },
  flags: { type: "string" },
  "kill-switch": { type: "boolean", default: false },
  "min-version": { type: "string" },
  "pub-date": { type: "string" },
  notes: { type: "string" },
  out: { type: "string" },
  "keys-dir": { type: "string" },
};

function main(argv) {
  const { values, positionals } = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true });
  const [command, arg] = positionals;
  const keys = () => loadKeys(values["keys-dir"]);
  const current = () =>
    values.current ? readSignedManifest(values.current, values["current-sig"], keys()) : undefined;
  const pubDate = values["pub-date"] ?? nowRfc3339();

  switch (command) {
    case "tag-info": {
      required(values, "conf", "package");
      const read = (file) => JSON.parse(readFileSync(file, "utf-8")).version;
      const info = tagInfo(arg ?? "", read(values.conf), read(values.package));
      return `version=${info.version}\nchannel=${info.channel}\n`;
    }
    case "release":
      required(values, "tag", "version", "channel", "installer", "signature", "out");
      writeManifest(
        values.out,
        releaseManifest({
          ...values,
          signature: readFileSync(values.signature),
          current: current(),
          pubDate,
          keys: keys(),
        }),
      );
      return "";
    case "release-flags":
      required(values, "flags", "version");
      return `force=${releaseForced(values.flags, values.version)}\n`;
    case "promote":
      required(values, "source", "version", "channel", "rollout", "out");
      writeManifest(
        values.out,
        promoteManifest({
          source: readSignedManifest(values.source, values["source-sig"], keys()),
          version: values.version,
          channel: values.channel,
          rollout: rollout(values.rollout),
          force: values.force,
          minVersion: values["min-version"] || undefined,
          killSwitch: values["kill-switch"],
          current: current(),
          pubDate,
        }),
      );
      return "";
    case "verify": {
      required(values, "manifest", "sig");
      const { keyId } = verifySignature(readFileSync(values.manifest), readFileSync(values.sig), keys());
      return `key=${keyId}\n`;
    }
    case "endpoints":
      return `${JSON.stringify(channelEndpoints(arg))}\n`;
    default:
      fail(`unknown command ${JSON.stringify(command)} (tag-info | release | release-flags | promote | verify | endpoints)`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.stdout.write(main(process.argv.slice(2)));
  } catch (error) {
    process.stderr.write(`make-manifest: ${error instanceof UsageError ? error.message : error.stack}\n`);
    process.exit(1);
  }
}
