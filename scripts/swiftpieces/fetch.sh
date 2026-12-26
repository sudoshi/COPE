#!/usr/bin/env bash
# Downloads the SwiftPieces components listed in pieces.lock into the gitignored
# Vendor folder. Every file must match its recorded SHA-256 or nothing changes.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
lock="$here/pieces.lock"
vendor="$here/../../apps/ios/Packages/SwiftPieces/Sources/SwiftPieces/Vendor"

commit="$(awk '$1 == "commit" { print $2 }' "$lock")"
[[ "$commit" =~ ^[0-9a-f]{40}$ ]] || { echo "pieces.lock: bad commit" >&2; exit 1; }
sums="$(grep -E '^[0-9a-f]{64}  ' "$lock" | awk '{ n = split($2, p, "/"); print $1 "  " p[n] }')"

verify() { [ -d "$1" ] && (cd "$1" && shasum -a 256 -c - >/dev/null 2>&1 <<<"$sums"); }
count="$(wc -l <<<"$sums" | tr -d ' ')"
if verify "$vendor" && [ "$(find "$vendor" -type f | wc -l | tr -d ' ')" = "$count" ]; then
  echo "SwiftPieces: $count files already match ${commit:0:7}."
  exit 0
fi

mkdir -p "$(dirname "$vendor")"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
grep -E '^[0-9a-f]{64}  ' "$lock" | awk '{ print $2 }' | xargs -P 6 -I{} sh -c \
  'curl -fsSL --retry 3 --max-time 30 -o "$1/$(basename "$2")" "https://raw.githubusercontent.com/Saivion/SwiftPieces/$3/$2"' \
  _ "$tmp" {} "$commit"
if ! verify "$tmp"; then
  echo "SwiftPieces: checksum mismatch or missing file; Vendor left unchanged." >&2
  exit 1
fi
rm -rf "$vendor"
mkdir "$vendor"
cp "$tmp"/* "$vendor/"
echo "SwiftPieces: fetched $count files at ${commit:0:7}."
