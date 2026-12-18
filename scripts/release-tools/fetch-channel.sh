#!/usr/bin/env bash
# Downloads a channel's published manifest and signature into <dir>/latest.json(.minisig).
#
#   fetch-channel.sh <channel> <dir> [--required]
#
# HTTP 404 (nothing published yet) leaves <dir> empty, unless --required; anything else that is
# not 200 fails, so a network error never silently drops `acc.previous`.
set -euo pipefail

channel=$1
dir=$2
# `tr`: jq.exe on Windows (Git Bash) ends lines with CRLF, which `$(...)` would keep.
url=$(node scripts/release-tools/make-manifest.mjs endpoints "$channel" | jq -er '.[0]' | tr -d '\r')
mkdir -p "$dir"

code=$(curl -sSL --retry 3 -o "$dir/latest.json" -w '%{http_code}' "$url")
case "$code" in
  200)
    curl -fsSL --retry 3 -o "$dir/latest.json.minisig" "$url.minisig"
    ;;
  404)
    rm -f "$dir/latest.json"
    if [ "${3:-}" = "--required" ]; then
      echo "::error::no $channel manifest is published at $url"
      exit 1
    fi
    echo "No $channel manifest published yet ($url)."
    ;;
  *)
    echo "::error::fetching $url returned HTTP $code"
    exit 1
    ;;
esac
