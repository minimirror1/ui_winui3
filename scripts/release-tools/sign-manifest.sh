#!/usr/bin/env bash
# Signs a release manifest with the primary updater key and leaves `<manifest>.minisig` next to it,
# then verifies it against the compiled-in keys. Run from the repository root after
# `pnpm install` in app/ (for the Tauri CLI).
#
#   TAURI_SIGNING_PRIVATE_KEY / TAURI_SIGNING_PRIVATE_KEY_PASSWORD: the primary key (CI secrets).
#
# `tauri signer sign` writes `<file>.sig` as base64 of the minisign text; the published
# `latest.json.minisig` is the decoded, standard minisign file (acc-update accepts either).
set -euo pipefail

manifest=$(realpath "$1")
: "${TAURI_SIGNING_PRIVATE_KEY:?the primary signing key is not set}"

(cd app && pnpm tauri signer sign "$manifest" >/dev/null)
base64 -d "$manifest.sig" > "$manifest.minisig"
rm "$manifest.sig"
node scripts/release-tools/make-manifest.mjs verify --manifest "$manifest" --sig "$manifest.minisig"
