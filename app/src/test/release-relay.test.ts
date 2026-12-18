import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * `scripts/release-tools/relay.sh` against a local bare stand-in for acc-releases
 * (`ACC_RELEASES_REMOTE`, a `file://` URL so the shallow clone is really shallow; ssh is not used
 * except in the ssh-quoting test, which runs a fake ssh that execs the git command locally).
 * GitHub runs a push-triggered workflow from the pushed commit's own tree, so the relay branch must
 * sit on top of the default branch that carries `publish.yml`, not be an orphan.
 */

const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const REPO_DIR = path.resolve(APP_DIR, "..");
const SCRIPT = path.join(REPO_DIR, "scripts", "release-tools", "relay.sh");
const PUBLISH_YML = readFileSync(
  path.join(REPO_DIR, "release-relay", "acc-releases", ".github", "workflows", "publish.yml"),
  "utf-8",
);

function git(cwd: string, ...args: string[]): string {
  const result = spawnSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.invalid", ...args], {
    cwd,
    encoding: "utf-8",
  });
  expect(result.stderr).not.toMatch(/fatal/);
  expect(result.status).toBe(0);
  return result.stdout.trim();
}

function write(file: string, text: string) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
}

/** A bare acc-releases whose default branch `main` holds the relay workflow. */
function accReleases(): { bare: string; remote: string; main: string } {
  const root = mkdtempSync(path.join(tmpdir(), "acc-relay-"));
  const seed = path.join(root, "seed");
  const bare = path.join(root, "acc-releases.git");
  git(root, "init", "-q", "-b", "main", seed);
  write(path.join(seed, ".github", "workflows", "publish.yml"), PUBLISH_YML);
  write(path.join(seed, "README.md"), "acc-releases\n");
  git(seed, "add", "-A");
  git(seed, "commit", "-q", "-m", "init");
  git(root, "clone", "-q", "--bare", seed, bare);
  return { bare, remote: pathToFileURL(bare).href, main: git(bare, "rev-parse", "main") };
}

function staged(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "acc-relay-stage-"));
  write(path.join(dir, "publish.json"), '{"tag":"v1.1.20-rc.1","channel":"canary"}\n');
  write(path.join(dir, "release", "ACC_1.1.20-rc.1_x64-setup.exe"), "installer\n");
  write(path.join(dir, "release", "ACC_1.1.20-rc.1_x64-setup.exe.sig"), "sig\n");
  write(path.join(dir, "channel", "latest.json"), "{}\n");
  write(path.join(dir, "channel", "latest.json.minisig"), "minisig\n");
  return dir;
}

function relay(remote: string, branch: string, dir: string, env: Record<string, string> = {}) {
  const result = spawnSync("bash", [SCRIPT, branch, dir], {
    encoding: "utf-8",
    env: {
      ...process.env,
      ACC_RELEASES_REMOTE: remote,
      ACC_RELEASES_DEPLOY_KEY: "TEST-ONLY dummy key",
      ...env,
    },
  });
  return { status: result.status, stderr: result.stderr };
}

describe("relay.sh", () => {
  it("pushes one commit on top of the default branch, keeping publish.yml in the tree", () => {
    const { bare, remote, main } = accReleases();
    const branch = "publish/v1.1.20-rc.1";

    expect(relay(remote, branch, staged())).toMatchObject({ status: 0 });

    const ref = `refs/heads/${branch}`;
    expect(git(bare, "rev-parse", `${ref}^`)).toBe(main);
    expect(git(bare, "show", `${ref}:.github/workflows/publish.yml`)).toBe(PUBLISH_YML.trim());
    expect(git(bare, "diff", "--name-only", main, ref).split("\n").sort()).toEqual([
      "channel/latest.json",
      "channel/latest.json.minisig",
      "publish.json",
      "release/ACC_1.1.20-rc.1_x64-setup.exe",
      "release/ACC_1.1.20-rc.1_x64-setup.exe.sig",
    ]);
    expect(git(bare, "show", `${ref}:publish.json`)).toBe('{"tag":"v1.1.20-rc.1","channel":"canary"}');
    expect(git(bare, "rev-parse", "main")).toBe(main);
  });

  it("replaces its own earlier branch on a retried run", () => {
    const { bare, remote, main } = accReleases();
    const branch = "publish/v1.1.20-rc.1";
    expect(relay(remote, branch, staged())).toMatchObject({ status: 0 });
    const dir = staged();
    write(path.join(dir, "channel", "latest.json"), '{"retry":true}\n');

    expect(relay(remote, branch, dir)).toMatchObject({ status: 0 });

    expect(git(bare, "rev-parse", `refs/heads/${branch}^`)).toBe(main);
    expect(git(bare, "show", `refs/heads/${branch}:channel/latest.json`)).toBe('{"retry":true}');
  });

  it("commits the staged bytes verbatim under core.autocrlf=true (the Windows runner default)", () => {
    const { bare, remote } = accReleases();
    const dir = staged();
    const crlf = '{\r\n  "tag": "v1.1.20-rc.1"\r\n}\r\n';
    write(path.join(dir, "publish.json"), crlf);
    const gitconfig = path.join(mkdtempSync(path.join(tmpdir(), "acc-relay-cfg-")), "gitconfig");
    writeFileSync(gitconfig, "[core]\n\tautocrlf = true\n");

    const result = relay(remote, "publish/v1.1.20-rc.1", dir, { GIT_CONFIG_GLOBAL: gitconfig });

    expect(result).toMatchObject({ status: 0 });
    const blob = spawnSync("git", ["cat-file", "blob", "refs/heads/publish/v1.1.20-rc.1:publish.json"], {
      cwd: bare,
      encoding: "utf-8",
    });
    expect(blob.stdout).toBe(crlf);
  });

  // Windows Git Bash hands git an ssh path like "C:/Program Files/Git/usr/bin/ssh"; git runs
  // GIT_SSH_COMMAND through `sh -c`, which once split it at the space (canary run on v1.1.20-rc.14).
  it("clones and pushes over ssh when the ssh, key and known_hosts paths have spaces and quotes", () => {
    const { bare, main } = accReleases();
    const root = mkdtempSync(path.join(tmpdir(), "acc-relay-ssh-"));
    const fakeSsh = path.join(root, "Program Files", "Git", "usr", "bin", "ssh");
    // Records each invocation's argv (one per line, then "--") and the key it was given, then runs
    // the remote git command locally in place of the ssh hop.
    write(
      fakeSsh,
      [
        "#!/bin/sh",
        'printf "%s\\n" "$@" -- >> "$FAKE_SSH_LOG"',
        'while [ "$1" != "-i" ]; do shift; done; cat "$2" >> "$FAKE_SSH_LOG.keys"',
        'for last; do :; done; exec sh -c "$last"',
        "",
      ].join("\n"),
    );
    chmodSync(fakeSsh, 0o755);
    const tmp = path.join(root, "tmp dir it's \\ here");
    mkdirSync(tmp);
    const log = path.join(root, "ssh.log");
    const branch = "publish/v1.1.20-rc.14";

    const result = relay(`git@acc-releases.invalid:${bare}`, branch, staged(), {
      ACC_RELEASES_SSH: fakeSsh,
      TMPDIR: tmp,
      FAKE_SSH_LOG: log,
    });

    expect(result).toMatchObject({ status: 0 });
    expect(git(bare, "rev-parse", `refs/heads/${branch}^`)).toBe(main);
    const calls = readFileSync(log, "utf-8").split("--\n").filter(Boolean).map((call) => call.trimEnd().split("\n"));
    expect(calls.map((argv) => argv.at(-1)?.split(" ")[0])).toEqual(["git-upload-pack", "git-receive-pack"]);
    for (const argv of calls) {
      const key = argv[argv.indexOf("-i") + 1];
      const work = path.dirname(key);
      expect(path.dirname(work)).toBe(tmp);
      expect(path.basename(key)).toBe("deploy_key");
      expect(argv).toContain(`UserKnownHostsFile=${work}/known_hosts`);
      expect(argv).toContain("git@acc-releases.invalid");
    }
    expect(readFileSync(`${log}.keys`, "utf-8")).toBe("TEST-ONLY dummy key\n".repeat(2));
  });

  it("refuses a staged dir that would change .github/", () => {
    const { bare, remote } = accReleases();
    const dir = staged();
    write(path.join(dir, ".github", "workflows", "publish.yml"), "on: push\n");

    const result = relay(remote, "publish/v1.1.20-rc.1", dir);

    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/must not contain \.github/);
    expect(git(bare, "branch", "--list", "publish/*")).toBe("");
  });

  it("refuses a branch outside publish/", () => {
    const { bare, remote } = accReleases();

    const result = relay(remote, "main", staged());

    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/must be under publish\//);
    expect(git(bare, "branch", "--list")).toBe("* main");
  });
});
