#!/usr/bin/env bash
# Keep this documented command and the app's own fixture suite in sync.
set -euo pipefail
exec bash "$(dirname "$0")/../apps/ios/Fixtures/check-in-test.sh" "$@"
