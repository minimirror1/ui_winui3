# TEST-ONLY fixtures: release manifests signed by the real `tauri signer`

**Nothing here is a real key, installer or release.** `keys/test.key.pub` is the public half of a
throwaway keypair generated once in a temp directory (`pnpm tauri signer generate --ci -p test`);
its private half was deleted right after signing and is not in the repository. The `.exe` files are
one-line text stand-ins.

How the files were made (tauri-cli 2.12.0), from the repo root:

1. `pnpm tauri signer sign --app-version <ver> <installer>` for each stand-in installer (`.exe.sig`,
   carrying `version:` in the trusted comment like `tauri build` does).
2. `node scripts/release-tools/make-manifest.mjs release …` → `stable-1.1.19.json` (stable, 2026-11-10)
   and `canary.json` (`v1.1.20-rc.1`, 2026-11-20); `… promote …` with `--rollout 25
   --min-version 1.1.18 --current stable-1.1.19.json` → `stable.json` (2026-11-21).
3. `pnpm tauri signer sign <manifest>` for each manifest (`.json.sig`, base64 of the minisign text,
   exactly as CI's sign step gets it before decoding it to `latest.json.minisig`).

Checked by `../../tauri_signer_fixture.rs` (signature formats, parser, policy) and by
`app/src/test/release-manifest.test.ts` (the script still reproduces these manifests byte for byte).
Regenerating means a new throwaway key: replace `keys/test.key.pub` and every `.sig` together.
