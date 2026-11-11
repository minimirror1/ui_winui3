# acc-update

The pure logic of ACC self-update: what a manifest says, whether it can be trusted, what a client
should do about it, and how to remember whether the last launches worked. **No Tauri, no async, no
network** unless the optional `http` feature is on, so the app and the later launcher binary
(Option B in the update design note) link the same code and cannot disagree.

Dependencies are deliberately few: `serde`, `serde_json`, `semver`, `minisign-verify`, `sha2`,
`base64`, `chrono` (no clock), `url`, `thiserror`. `reqwest` (blocking, rustls) only with `http`.

## Modules

| Module | What it does |
|---|---|
| `manifest` | `latest.json`: Tauri's static format plus the optional `acc` block. Strict, typed validation (`ManifestError`); unknown extra fields are ignored. |
| `signature` | Minisign verification of the manifest (detached `latest.json.minisig`) and of artifacts (Tauri's `signature` field) against a **set** of trusted keys (primary + break-glass), reporting which key id matched. Anti-replay: `check_not_stale`. |
| `policy` | `decide(current, &manifest, &ClientContext) -> Decision`: up to date, update (forced or not), rollback, kill switch, not in rollout, wrong channel, no platform, stale. Deterministic rollout bucket. |
| `launch_state` | `launch-state.json`: consecutive failures per version, safe-mode trigger (>= 2), clean-exit and last-failure text, atomic save, tolerant load. |
| `session` | One process's driver for `launch_state`: the **healthy rule** (frontend ready *and* alive >= 60 s), panic / clean-exit handling, no clock of its own. |
| `safe_mode` | `--safe-mode` argument, `ACC_SAFE_MODE` variable, crash loop: `decide(args, env, state, version) -> Option<SafeModeReason>`. |
| `scheduler` | First check after 10 s, then every 4 h, exponential backoff after failures (5, 10, 20 ... min, capped at 4 h); the relaunch gate (`BusyInput` -> `Go` / `Wait(reasons)`); download-progress throttle. |
| `config` | Reads `plugins.updater` from `tauri.conf.json`; `evaluate` -> `Configured` or `NotConfiguredReason` (empty / invalid pubkey, no usable endpoint). `COMPILED_PUBKEYS`: primary + break-glass, from `keys/*.key.pub`. |
| `status` | The UI contract (`UpdaterStatus`, `UpdateError {endpoint, stage, detail, elapsed_ms}`), and `interpret(decision, manifest, current)`: what to show and whether to install automatically. |
| `history` | `update-history.json`: anti-replay clock, last check, remembered kill-switch demand, bounded log of what was tried. |
| `handoff` | The install handoff to `acc-launcher`: `updates/<version>-setup.exe` + `.sig` + `pending-update.json` (`stage`, `stage_verified`, `load`, `clear`), `verify` (names stay inside `updates/`, trusted signature, newer version unless a rollback), and `install_route` (hand off only when `ACC_LAUNCHED_BY=acc-launcher` and `launcher.lock` is held). |
| `snapshot` | `backups/<from-version>/` before an install: top-level plan (`plan`), `std::fs` copy, pruning to the newest 2. |
| `endpoints` | URL policy, the ordered fallback list (remembered endpoints, then defaults, then launcher-only last resort), the `Fetcher` trait and `fetch_first_ok`, and the `Stage` classification (`Dns`/`Tcp`/`Tls`/`Http`/`Manifest`/`Signature`). |
| `http` (feature `http`) | A blocking `HttpFetcher`: https-only redirects, 1 MiB body cap, errors attributed to a stage. |

## Manifest

Tauri's own format, so `tauri-plugin-updater` keeps working untouched; the plugin ignores `acc`.

```json
{
  "version": "1.1.20",
  "notes": "…",
  "pub_date": "2026-11-20T02:00:00Z",
  "platforms": {
    "windows-x86_64": {
      "signature": "<base64 of the .sig file text>",
      "url": "https://updates.example.com/acc/stable/1.1.20/setup.exe"
    }
  },
  "acc": {
    "schema": 1,
    "channel": "stable",
    "min_version": "1.1.18",
    "force": false,
    "kill_switch": false,
    "rollout_percent": 100,
    "previous": { "version": "1.1.19", "url": "https://…", "signature": "…" },
    "endpoints": ["https://updates.example.com/acc/stable/latest.json"]
  }
}
```

* `pub_date` is **required** here (the plugin treats it as optional): it is the anti-replay clock.
* `acc.schema` must be `1`; anything else is `UnsupportedSchema`. Every other `acc` field is optional
  (no channel restriction, not forced, no kill switch, 100 %, no `previous`, no endpoints).
* `min_version <= version` and `previous.version < version` are enforced.
* Platform keys follow the plugin: `{os}-{arch}-{installer}` (`windows-x86_64-nsis`) is tried before
  `{os}-{arch}`.
* URLs must be `https`; plain `http` is accepted only to `localhost` / `127.0.0.1` / `[::1]`, for
  tests. Credentials in a URL are rejected.

### Decision order

`stale` → `channel` → `kill switch` (client below `version`) → `rollback request` → `up to date` →
`no platform` → `forced` (below `min_version`, or `force`) → `rollout`. Downgrades happen **only**
through `acc.previous`, and only when the client asks (`RollbackRequest::CrashLoop` or `Explicit`).
The manifest's own `version` never moves a client backwards. To retire a bad build N, publish the
fixed build as `version` and then set `kill_switch`.

The rollout bucket is `SHA-256(pc_id | 0x00 | version)`, first 8 bytes big-endian, modulo 100; a PC is
in the share when `bucket < rollout_percent`. It is pinned by a golden test because a server-side
rollout would have to reproduce it.

## Signatures

Both the manifest `.minisig` and the artifact `signature` are minisign. Verified against
`tauri-plugin-updater` 2.13.1: the manifest's `signature` field and `tauri.conf.json`'s `pubkey` are
each **base64 of the corresponding file's text** (not the raw file). `TrustedKeys::parse` accepts that
form, the plain `.pub` text, or the bare key line. Like the plugin, legacy (non-prehashed) signatures
are accepted, and a `version:` in the artifact's trusted comment must equal the announced version.

Always go through `signature::open_manifest`: it verifies **before** parsing, so unsigned bytes never
reach the parser. Unsigned, wrong-key (`UnknownKey`), and tampered (`Invalid`) are distinct errors.

## How the app and the launcher use it

```text
endpoints = ordered_endpoints(cache.endpoints, default_endpoints_for(channel), launcher_last_resort_or_empty)
fetched   = fetch_first_ok(fetcher, endpoints, trusted_keys, last_accepted_pub_date)?
cache.remember(fetched.signed.manifest.acc.endpoints); cache.save(..)
decision  = decide(current_version, &fetched.signed.manifest, &client_context)
// Update/Rollback/KillSwitch -> download target.url, then
// verify_artifact(bytes, target.signature, keys, &target.version, require_signed_version)
// before running the installer. Persist the manifest's pub_date as last_accepted once it verified
// (the same manifest again has an equal date, which is accepted).

state = LaunchState::load(path); state.record_start(version, now);
if state.should_enter_safe_mode(version) { /* skip services, show recovery */ }
state.save(path);        // later: record_healthy() / record_failure() + save
```

The app supplies its own `Fetcher` (it already has an async HTTP stack) or none at all; the launcher
enables `http`. What each side persists, and where, is theirs to decide; this crate only offers
`LAUNCH_STATE_FILE` and `ENDPOINT_CACHE_FILE` as conventional names.

## Kill switch scope

`policy::KILL_SWITCH_SCOPE` decides whom `acc.kill_switch` stops: `BelowManifestVersion` (today:
only clients older than `version`) or `AllClients` (also clients already on `version`, which then
stay stopped until a newer release is published). `decide` uses the constant, `decide_with_scope`
takes the scope as a parameter and both are tested, so changing the behaviour is a one-line edit to
the constant.

## The app side (`src-tauri/src/updater.rs`, `launch.rs`)

Thin glue; every decision above is in this crate. Per check: `config::evaluate` (off = status
`notConfigured`, nothing else happens) -> `fetch_first_ok` with `HttpFetcher` -> `policy::decide` ->
`status::interpret`. A plain newer release is **offered** and waits for "지금 설치"; forced updates
(`min_version`, `force`, crash-loop fix), rollbacks and a kill switch with an installable release
install **automatically**. `required` is the kill-switch flag shown in the UI; the demanded version
is remembered in `update-history.json` so it survives a restart.

An install points `tauri-plugin-updater` at the one endpoint that served the verified manifest, with
the key that signed it, and then **replaces the plugin's artifact URL, signature and version with
the verified manifest's target** before downloading; that is also how `acc.previous` (rollback) is
installed, which the plugin cannot do on its own. Order: download (verified by the plugin) ->
snapshot of the data directory (a failure is logged, the update still goes ahead) -> wait while a
motion file transfer is running or a relay is unlocked (`scheduler::relaunch_gate`, the same rule
for forced and optional updates) -> start the installer.

Launch state is recorded before `AppState::new`; the panic hook records a failure (first panic only,
and never after the launch was healthy); the frontend's `app_frontend_ready` starts the 60 s timer;
a normal quit records a clean exit. Safe mode (`--safe-mode`, `ACC_SAFE_MODE`, or two failed launches
of one version) starts no background loops, refuses serial connections and backend services, and
sends the main window to `recovery.html`.

### Where the launcher handoff goes

Under the launcher (`handoff::install_route` is `Handoff`), `updater.rs` replaces the last step: it
calls `handoff::stage_verified` (verified bytes to `updates/<version>-setup.exe`, the manifest's
signature, then the `pending-update.json` marker) and exits with `EXIT_INSTALL_UPDATE`; the launcher
re-verifies with `handoff::verify`, runs the installer, relaunches and confirms health. Without the
launcher the plugin still starts the installer itself.
Everything before that step (check, policy, download, snapshot, the relaunch gate) stays in the app.
The launcher reuses `launch_state`, `session`, `safe_mode` and `endpoints` as they are.

### Known limits

* **Safe mode from a crash loop is sticky until the version changes**: its launches never report
  healthy (the recovery page is not the React app), so the streak keeps counting. The way out is an
  update (or a rollback) — a different version resets the counter. `--safe-mode` itself is not
  remembered; it is only the argument of that launch.
* The plugin passes the process arguments to the relaunched app after an NSIS update, so an app
  started with `--safe-mode` comes back in safe mode after updating.
* Panics before `launch::begin` (plugin / builder construction) are not recorded: that failure family
  is the launcher's job, not this one's.
* The `backups/` snapshot is made but nothing restores it yet.

## Keys and endpoints

`keys/primary.key.pub` (CI signs with it; `tauri.conf.json` `plugins.updater.pubkey` is the same
string) and `keys/breakglass.key.pub` (offline only) are compiled in with `include_str!`
(`config::COMPILED_PUBKEYS`). Public halves only; custody and the break-glass procedure are in
`docs/remote-update.md`.

`endpoints::DEFAULT_ENDPOINTS` (stable) and `CANARY_ENDPOINTS` are the fixed-tag releases `stable` /
`canary` of the public, releases-only repo `minimirror1/acc-releases`
(`…/releases/download/<channel>/latest.json`, signature at `….minisig`), filled by the release relay
(`.github/workflows/release.yml`, `promote.yml`, `release-relay/`). The intended order once they
exist is company host, Hong Kong mirror, then this one as the last resort.

The endpoint cache is not keyed by channel: when a per-PC channel setting arrives, switching it must
clear `update-endpoints.json`, or the old channel's manifest keeps answering (as a channel mismatch).

## Tests

```text
cargo test -p acc-update                    # logic, no network
cargo test -p acc-update --features http    # + local 127.0.0.1 fault injection (tests/http_fallback.rs)
```

`tests/status_contract.rs` pins the JSON the frontend reads against
`tests/fixtures/updater-status.golden.json`; `app/src/ipc/updater.test.ts` checks the TypeScript
mirror against the same file.

No private key material is committed. Tests generate ephemeral Ed25519 keypairs in memory and write the
minisign file format themselves (`src/testkit.rs`, `#[cfg(test)]`, TEST-ONLY); the only fixed
signature is one from `minisign-verify`'s own documentation, which proves a signature made by real
minisign verifies here. `tests/tauri_signer_fixture.rs` checks manifests written by
`scripts/release-tools/make-manifest.mjs` and signed by the real `tauri signer sign` with a TEST-ONLY
throwaway key whose private half was deleted (`tests/fixtures/tauri-signer/README.md`).
