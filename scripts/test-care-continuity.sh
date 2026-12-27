#!/usr/bin/env bash
# Runs all migrations and the care handoff checks on a disposable, socket-only cluster.
# Requires PostgreSQL 16+ command line tools on PATH and the workspace dependencies.
# Pass --ios to drive the care flows from a simulator reserved for fictional data.
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ $# -gt 0 && $1 != --ios ]]; then
  echo "Usage: $0 [--ios [xcodebuild options]]" >&2
  exit 2
fi
for tool in initdb pg_ctl createdb node; do
  command -v "$tool" >/dev/null || { echo "Missing $tool on PATH" >&2; exit 1; }
done
umask 077
root=$(mktemp -d /tmp/cope-continuity.XXXXXXXX)
work=$(cd "$root" && pwd -P)
db="$work/local-db"
pid=
cleanup() {
  if [[ -n "$pid" ]]; then
    kill "$pid" 2>/dev/null || true
    wait "$pid" 2>/dev/null || true
  fi
  if [[ -e "$db/data/postmaster.pid" ]]; then
    pg_ctl -D "$db/data" -m fast -w stop >/dev/null || return
  fi
  rm -rf -- "$work"
}
trap cleanup EXIT
mkdir -p "$db/socket"
initdb -D "$db/data" -U copeqa --encoding=UTF8 --locale=C --auth-local=trust --auth-host=reject >/dev/null
pg_ctl -D "$db/data" -l "$db/postgres.log" -o "-k $db/socket -c listen_addresses='' -p 58478" -w start >/dev/null
# Ignore configured services, secrets and pre-existing database URLs.
isolated=(env -i PATH="$PATH" HOME="$work" WORK="$work" PGHOST="$db/socket" PGPORT=58478
  PGUSER=copeqa PGDATABASE=copeqa DATABASE_URL=postgresql:///copeqa)
"${isolated[@]}" createdb copeqa
"${isolated[@]}" node --import tsx/esm packages/db/src/migrate.ts >"$db/migration.log" 2>&1 || {
  tail -24 "$db/migration.log" >&2
  exit 1
}
checks=("${isolated[@]}" node --import tsx/esm scripts/test-care-continuity.mjs)
if [[ $# -eq 0 ]]; then
  "${checks[@]}"
  exit
fi
shift
npm run native:ios:generate
"${checks[@]}" --ios &
pid=$!
for attempt in {1..200}; do
  [[ -e "$work/ready" ]] && break
  kill -0 "$pid" 2>/dev/null || break
  sleep 0.1
done
[[ -e "$work/ready" ]] || { echo "Care fixture failed to start" >&2; exit 1; }
export TEST_RUNNER_COPE_RUN_WAVE1_UI=1 TEST_RUNNER_COPE_RUN_FIXTURE_UI=1
export TEST_RUNNER_COPE_UI_TEST_API_BASE_URL=http://127.0.0.1:38421
xcodebuild test -project apps/ios/COPE.xcodeproj -scheme 'COPE Development' \
  -configuration Debug -destination "${COPE_SIMULATOR_DESTINATION:-platform=iOS Simulator,name=iPhone 17}" \
  -parallel-testing-enabled NO \
  -only-testing:COPEUITests/COPEUITests/testClinicianAcknowledgementVisibleOnThatMessage \
  -only-testing:COPEUITests/COPEUITests/testHeavyDayRequiresConfirmationAndCanUpgradeSameDay \
  -only-testing:COPEUITests/COPEUITests/testLostSubmitResponseReplaysOnlySubmitOnReopen \
  -only-testing:COPEUITests/COPEUITests/testReviewDisappearsWhenSharedTopicsChange \
  -only-testing:COPEUITests/COPEUITests/testSubmitRequestedSleepCheckIn \
  -only-testing:COPEUITests/COPEUITests/testVisitTakeawayIsPrivateUntilOpened "$@"
touch "$work/done"
wait "$pid"
pid=
