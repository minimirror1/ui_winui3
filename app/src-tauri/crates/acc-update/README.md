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
| `launch_state` | `launch-state.json`: consecutive failures per version, safe-mode trigger (>= 2), atomic save, tolerant load. |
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
endpoints = ordered_endpoints(cache.endpoints, DEFAULT_ENDPOINTS, launcher_last_resort_or_empty)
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

## Placeholder endpoint

`endpoints::DEFAULT_ENDPOINTS` currently holds
`https://github.com/minimirror1/acc-releases/releases/latest/download/latest.json`.
**The `acc-releases` repository does not exist yet**; the constant is a placeholder for a public,
releases-only repo. The intended order once they exist is company host, Hong Kong mirror, then this
one as the last resort. Nothing in this crate creates or contacts any of them.

## Tests

```text
cargo test -p acc-update                    # logic, no network
cargo test -p acc-update --features http    # + local 127.0.0.1 fault injection (tests/http_fallback.rs)
```

No key material is committed. Tests generate ephemeral Ed25519 keypairs in memory and write the
minisign file format themselves (`src/testkit.rs`, `#[cfg(test)]`, TEST-ONLY); the only fixed
signature is one from `minisign-verify`'s own documentation, which proves a signature made by real
minisign verifies here.
