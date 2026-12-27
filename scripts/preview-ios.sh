#!/usr/bin/env bash
# A temporary iPhone with a local sample service. Only use fictional information.
set -euo pipefail

cd "$(dirname "$0")/.."
usage() {
  cat <<'HELP'
Usage: bash scripts/preview-ios.sh [today|welcome|returning|sleep|care|visit]
  today       Today and 14 days of sample history, including missing days
  welcome     Public pause, crisis support and sleep without signing in
  returning   A first visit back after several days away
  sleep       A short night and a shortcut to the sleep guide
  care        A message acknowledged by a care team member
  visit       Shared visit topics, a reviewed agenda and medication

Use fictional entries only. No one receives messages sent to the sample service.
Press Control-C in this terminal to end the preview and discard its simulator.
HELP
}
[[ $# -le 1 ]] || { usage >&2; exit 2; }
case "${1:-today}" in
  today) account=patterns ;;
  welcome) account= ;;
  returning) account=returning ;;
  sleep) account=rest ;;
  care) account=acknowledged ;;
  visit) account=reviewed ;;
  --help|-h) usage; exit 0 ;;
  *) usage >&2; exit 2 ;;
esac

for tool in xcrun xcodegen xcodebuild node npm; do
  command -v "$tool" >/dev/null || { echo "Missing $tool on PATH" >&2; exit 1; }
done

umask 077
log=$(mktemp)
device=
pid=
cleanup() {
  if [[ -n "$pid" ]]; then
    kill "$pid" 2>/dev/null || true
    wait "$pid" 2>/dev/null || true
  fi
  # Only the device this invocation created can be selected for removal.
  if [[ -n "$device" ]]; then
    xcrun simctl shutdown "$device" 2>/dev/null || true
    xcrun simctl delete "$device" || echo "Could not remove the preview simulator $device" >&2
  fi
  rm -f "$log"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM HUP

port=38422
base="http://127.0.0.1:$port"
COPE_FIXTURE_PORT=$port COPE_FIXTURE_FAIL_ONCE='' node apps/ios/Fixtures/CheckIn.mjs >"$log" 2>&1 &
pid=$!
for attempt in {1..80}; do
  grep -q "Synthetic iOS fixture listening on 127.0.0.1:$port" "$log" && break
  kill -0 "$pid" 2>/dev/null || break
  sleep 0.1
done
if ! grep -q "Synthetic iOS fixture listening on 127.0.0.1:$port" "$log"; then
  cat "$log" >&2
  exit 1
fi

echo "Preparing a temporary iPhone 17. Enter fictional information only."
npm run native:ios:generate
device=$(xcrun simctl create 'COPE Preview · Fictional' com.apple.CoreSimulator.SimDeviceType.iPhone-17)
xcrun simctl boot "$device"
derived="$PWD/apps/ios/build/preview-simulator"
xcodebuild -quiet build -project apps/ios/COPE.xcodeproj -scheme 'COPE Development' \
  -configuration Debug -destination "platform=iOS Simulator,id=$device" \
  -derivedDataPath "$derived" "COPE_API_BASE_URL=$base"
app="$derived/Build/Products/Debug-iphonesimulator/COPE.app"
if [[ $(plutil -extract COPEAPIBaseURL raw "$app/Info.plist") != "$base" ]]; then
  echo 'The preview requires its local sample service.' >&2
  exit 1
fi
xcrun simctl bootstatus "$device" >/dev/null
xcrun simctl install "$device" "$app"
open -a Simulator --args -CurrentDeviceUDID "$device"

# Exclude inherited login fields and service overrides from the app environment.
params=("SIMCTL_CHILD_COPE_API_BASE_URL=$base")
if [[ -n "$account" ]]; then
  params+=("SIMCTL_CHILD_COPE_TEST_EMAIL=$account@example.invalid" SIMCTL_CHILD_COPE_TEST_PASSWORD=fixture-only)
fi
kill -0 "$pid"
env -i PATH="$PATH" HOME="$HOME" TMPDIR="${TMPDIR:-/tmp}" "${params[@]}" \
  xcrun simctl launch "$device" com.cope.app.dev
echo "Preview running on $device. Leave this terminal open. Press Control-C to end."
wait "$pid"
