#!/usr/bin/env bash
# Run from any directory. Use a simulator reserved for synthetic test data.
set -euo pipefail
cd "$(dirname "$0")/../../.."
fixture_log=$(mktemp)
COPE_FIXTURE_PORT=38421 COPE_FIXTURE_FAIL_ONCE=submit node apps/ios/Fixtures/CheckIn.mjs >"$fixture_log" 2>&1 &
pid=$!
cleanup() {
  kill "$pid" 2>/dev/null || true
  wait "$pid" 2>/dev/null || true
  rm "$fixture_log"
}
trap cleanup EXIT
for attempt in {1..50}; do
  if grep -q 'Synthetic iOS fixture listening' "$fixture_log"; then break; fi
  kill -0 "$pid" 2>/dev/null || break
  sleep 0.1
done
if ! grep -q 'Synthetic iOS fixture listening' "$fixture_log"; then
  cat "$fixture_log" >&2
  exit 1
fi
export TEST_RUNNER_COPE_RUN_WAVE1_UI=1 TEST_RUNNER_COPE_RUN_FIXTURE_UI=1 TEST_RUNNER_COPE_RUN_BACKEND_LOGIN_UI_TEST=1
export TEST_RUNNER_COPE_UI_TEST_API_BASE_URL=http://127.0.0.1:38421
export TEST_RUNNER_COPE_UI_TEST_EMAIL=tester@example.invalid TEST_RUNNER_COPE_UI_TEST_PASSWORD=fixture-only
npm run native:ios:generate
xcodebuild test -project apps/ios/COPE.xcodeproj -scheme 'COPE Development' \
  -configuration Debug -destination "${COPE_SIMULATOR_DESTINATION:-platform=iOS Simulator,name=iPhone 17}" \
  -parallel-testing-enabled NO "$@"
