#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
IOS_DIR="$ROOT_DIR/apps/ios"
CONFIG_PATH="$IOS_DIR/Config/release.json"
PROJECT_SPEC="$IOS_DIR/project.yml"
EXPORT_OPTIONS="$IOS_DIR/ExportOptions.plist"
ARCHIVE_PATH="${COPE_IOS_ARCHIVE_PATH:-$IOS_DIR/build/COPE.xcarchive}"
EXPORT_PATH="${COPE_IOS_EXPORT_PATH:-$IOS_DIR/build/export}"
SCHEME="${COPE_IOS_SCHEME:-COPE Production}"
CONFIGURATION="${COPE_IOS_CONFIGURATION:-Release}"
# Local, git-ignored record of uploaded build numbers. Archives get overwritten,
# so their own upload history is not a durable record.
UPLOAD_LOG="$IOS_DIR/build/uploaded-builds.txt"
TEMP_DIR=""

cleanup() {
  if [[ -n "$TEMP_DIR" ]]; then
    rm -rf "$TEMP_DIR"
  fi
}
trap cleanup EXIT

usage() {
  cat <<'EOF'
Usage: scripts/ios-testflight.sh <command>

Commands:
  validate  Check release config, XcodeGen spec, and export options.
  archive   Generate the Xcode project and create a production archive.
  export    Export an IPA from the production archive.
  upload    Upload the exported IPA to App Store Connect.
  all       Run archive, export, then upload.

Upload environment:
  APP_STORE_CONNECT_API_KEY_ID       App Store Connect API key ID.
  APP_STORE_CONNECT_API_ISSUER_ID    App Store Connect issuer ID.
  APP_STORE_CONNECT_API_KEY_PATH     Optional path to AuthKey_<key ID>.p8.

Optional:
  COPE_IOS_ALLOW_PROVISIONING_UPDATES=1  Pass -allowProvisioningUpdates to xcodebuild.
  COPE_IOS_ARCHIVE_PATH                  Override archive output path.
  COPE_IOS_EXPORT_PATH                   Override IPA export directory.
  COPE_IOS_SCHEME                        Override Xcode scheme.
  COPE_IOS_CONFIGURATION                 Override Xcode build configuration.
  COPE_IOS_BUILD_NUMBER                  Override the YYMMDDHHMM build number. Must be
                                         higher than any upload recorded on this Mac.
EOF
}

read_release_field() {
  local field="$1"
  node -e "const config = require(process.argv[1]); const value = config[process.argv[2]]; if (!value) process.exit(1); process.stdout.write(String(value));" "$CONFIG_PATH" "$field"
}

require_command() {
  local command_name="$1"
  if ! command -v "$command_name" >/dev/null 2>&1; then
    echo "Missing required command: $command_name" >&2
    exit 1
  fi
}

provisioning_args() {
  if [[ "${COPE_IOS_ALLOW_PROVISIONING_UPDATES:-0}" == "1" ]]; then
    printf '%s\n' "-allowProvisioningUpdates"
  fi
}

# Signing flags for archive/export. When an App Store Connect API key is
# configured, drive signing through it (headless — no Xcode account needed),
# which is how TestFlight builds are produced. Falls back to -allowProvisioningUpdates.
signing_args() {
  local key_id="${APP_STORE_CONNECT_API_KEY_ID:-}"
  local issuer="${APP_STORE_CONNECT_API_ISSUER_ID:-}"
  local key_path="${APP_STORE_CONNECT_API_KEY_PATH:-$HOME/.appstoreconnect/private_keys/AuthKey_${key_id}.p8}"
  if [[ -n "$key_id" && -n "$issuer" && -f "$key_path" ]]; then
    printf '%s\n' "-allowProvisioningUpdates" \
      "-authenticationKeyPath" "$key_path" \
      "-authenticationKeyID" "$key_id" \
      "-authenticationKeyIssuerID" "$issuer"
  else
    provisioning_args
  fi
}

validate_release_config() {
  require_command node

  local team_id app_id bundle_id
  team_id="$(read_release_field appleTeamId)"
  app_id="$(read_release_field appStoreConnectAppId)"
  bundle_id="$(read_release_field productionBundleIdentifier)"

  if [[ "$team_id" != "TKXPY255A2" ]]; then
    echo "Unexpected Apple Team ID in $CONFIG_PATH: $team_id" >&2
    exit 1
  fi

  if [[ "$app_id" != "6785638840" ]]; then
    echo "Unexpected App Store Connect App ID in $CONFIG_PATH: $app_id" >&2
    exit 1
  fi

  if [[ "$bundle_id" != "com.acumenus-cope.app" ]]; then
    echo "Unexpected production bundle identifier in $CONFIG_PATH: $bundle_id" >&2
    exit 1
  fi

  grep -q "DEVELOPMENT_TEAM: $team_id" "$PROJECT_SPEC" || {
    echo "XcodeGen spec does not use Apple Team ID $team_id" >&2
    exit 1
  }

  grep -q "PRODUCT_BUNDLE_IDENTIFIER: $bundle_id" "$PROJECT_SPEC" || grep -q "PRODUCT_BUNDLE_IDENTIFIER: \"$bundle_id\"" "$PROJECT_SPEC" || {
    echo "XcodeGen spec does not use production bundle identifier $bundle_id" >&2
    exit 1
  }

  grep -q "<string>$team_id</string>" "$EXPORT_OPTIONS" || {
    echo "ExportOptions.plist does not use Apple Team ID $team_id" >&2
    exit 1
  }

  grep -q "<string>app-store-connect</string>" "$EXPORT_OPTIONS" || {
    echo "ExportOptions.plist is not configured for App Store Connect export" >&2
    exit 1
  }

  echo "iOS release config valid: team=$team_id appStoreId=$app_id bundle=$bundle_id"
}

plist_value() {
  /usr/libexec/PlistBuddy -c "Print :$2" "$1" 2>/dev/null
}

# Highest production build number this Mac has a successful upload record for
# (0 if none). Uploads made elsewhere are only visible in App Store Connect.
highest_uploaded_build() {
  local bundle_id highest=0 plist number index
  bundle_id="$(read_release_field productionBundleIdentifier)"

  if [[ -f "$UPLOAD_LOG" ]]; then
    while IFS= read -r number; do
      if [[ "$number" =~ ^[1-9][0-9]{0,9}$ ]] && (( number > highest )); then
        highest="$number"
      fi
    done < "$UPLOAD_LOG"
  fi

  while IFS= read -r plist; do
    [[ "$(plist_value "$plist" ApplicationProperties:CFBundleIdentifier)" == "$bundle_id" ]] || continue
    index=0
    while plist_value "$plist" "Distributions:$index" >/dev/null; do
      if [[ "$(plist_value "$plist" "Distributions:$index:uploadEvent:state")" == "success" ]]; then
        number="$(plist_value "$plist" "Distributions:$index:uploadedBuildNumber" || true)"
        if [[ "$number" =~ ^[1-9][0-9]{0,9}$ ]] && (( number > highest )); then
          highest="$number"
        fi
      fi
      index=$((index + 1))
    done
  done < <(
    find "$IOS_DIR/build" -maxdepth 3 -path '*.xcarchive/Info.plist' -type f 2>/dev/null
    if [[ -f "$ARCHIVE_PATH/Info.plist" ]]; then
      printf '%s\n' "$ARCHIVE_PATH/Info.plist"
    fi
  )

  printf '%s' "$highest"
}

record_uploaded_build() {
  mkdir -p "$(dirname "$UPLOAD_LOG")"
  printf '%s\n' "$1" >> "$UPLOAD_LOG"
}

require_new_build_number() {
  local number="$1" highest="$2"

  # CFBundleVersion is kept to one integer that fits in a uint32.
  if [[ ! "$number" =~ ^[1-9][0-9]{0,9}$ ]] || (( number > 4294967295 )); then
    echo "Invalid build number '$number': use digits only, no leading zero, at most 4294967295." >&2
    exit 1
  fi

  if (( number <= highest )); then
    echo "Build number $number is not higher than $highest, the last upload recorded on this Mac." >&2
    exit 1
  fi
}

require_production_bundle() {
  local actual="$1" source="$2" expected
  expected="$(read_release_field productionBundleIdentifier)"
  if [[ "$actual" != "$expected" ]]; then
    echo "Refusing to upload $source: bundle identifier is '$actual', expected '$expected'." >&2
    exit 1
  fi
}

# Fail unless a directory is missing, empty, or holds only xcodebuild export output.
require_export_directory() {
  local dir="$1" entry name

  if [[ -L "$dir" || ( -e "$dir" && ! -d "$dir" ) ]]; then
    echo "Refusing to replace $dir: it is not a regular directory." >&2
    exit 1
  fi
  [[ -d "$dir" ]] || return 0

  while IFS= read -r entry; do
    name="$(basename "$entry")"
    case "$name" in
      *.ipa|DistributionSummary.plist|ExportOptions.plist|Packaging.log|.DS_Store)
        if [[ -f "$entry" && ! -L "$entry" ]]; then
          continue
        fi
        ;;
      upload)
        require_export_directory "$entry"
        continue
        ;;
    esac
    echo "Refusing to replace $dir: it contains '$name', which is not export output." >&2
    echo "Set COPE_IOS_EXPORT_PATH to a dedicated directory." >&2
    exit 1
  done < <(find "$dir" -mindepth 1 -maxdepth 1)
}

reset_export_directory() {
  require_export_directory "$1"
  rm -rf "$1"
  mkdir -p "$1"
}

generate_project() {
  require_command npm
  npm run native:ios:generate
}

archive_app() {
  require_command xcodebuild
  validate_release_config

  # Default to YYMMDDHHMM, which is monotonic and stays under CFBundleVersion's
  # uint32 limit. Override with COPE_IOS_BUILD_NUMBER if needed.
  local build_number highest
  build_number="${COPE_IOS_BUILD_NUMBER:-$(date +%y%m%d%H%M)}"
  highest="$(highest_uploaded_build)"
  require_new_build_number "$build_number" "$highest"
  echo "Build number: $build_number"

  # Archiving may overwrite the archive that holds the latest upload record.
  if (( highest > 0 )) && ! grep -qx "$highest" "$UPLOAD_LOG" 2>/dev/null; then
    record_uploaded_build "$highest"
  fi

  generate_project

  mkdir -p "$(dirname "$ARCHIVE_PATH")"

  local -a extra_args=()
  while IFS= read -r arg; do
    [[ -n "$arg" ]] && extra_args+=("$arg")
  done < <(signing_args)

  xcodebuild \
    -project "$IOS_DIR/COPE.xcodeproj" \
    -scheme "$SCHEME" \
    -configuration "$CONFIGURATION" \
    -archivePath "$ARCHIVE_PATH" \
    ${extra_args[@]+"${extra_args[@]}"} \
    CURRENT_PROJECT_VERSION="$build_number" \
    archive
}

export_app() {
  require_command xcodebuild
  validate_release_config

  if [[ ! -d "$ARCHIVE_PATH" ]]; then
    echo "Archive not found at $ARCHIVE_PATH. Run archive first." >&2
    exit 1
  fi

  reset_export_directory "$EXPORT_PATH"

  local -a extra_args=()
  while IFS= read -r arg; do
    [[ -n "$arg" ]] && extra_args+=("$arg")
  done < <(signing_args)

  xcodebuild \
    -exportArchive \
    -archivePath "$ARCHIVE_PATH" \
    -exportPath "$EXPORT_PATH" \
    -exportOptionsPlist "$EXPORT_OPTIONS" \
    ${extra_args[@]+"${extra_args[@]}"}
}

find_exported_ipa() {
  local -a ipas=()
  local ipa
  while IFS= read -r ipa; do
    ipas+=("$ipa")
  done < <(find "$EXPORT_PATH" -maxdepth 1 -name "*.ipa" -type f 2>/dev/null)

  if (( ${#ipas[@]} != 1 )); then
    echo "Expected exactly one IPA in $EXPORT_PATH, found ${#ipas[@]}. Run export first." >&2
    exit 1
  fi
  printf '%s' "${ipas[0]}"
}

install_api_key_if_needed() {
  local key_id="$1"
  local source_path="${APP_STORE_CONNECT_API_KEY_PATH:-}"

  if [[ -z "$source_path" ]]; then
    return
  fi

  if [[ ! -f "$source_path" ]]; then
    echo "APP_STORE_CONNECT_API_KEY_PATH does not point to a file: $source_path" >&2
    exit 1
  fi

  local key_dir="$HOME/.appstoreconnect/private_keys"
  local key_dest="$key_dir/AuthKey_${key_id}.p8"
  mkdir -p "$key_dir"
  cp "$source_path" "$key_dest"
  chmod 600 "$key_dest"
}

upload_app() {
  validate_release_config

  local key_id="${APP_STORE_CONNECT_API_KEY_ID:-}"
  local issuer_id="${APP_STORE_CONNECT_API_ISSUER_ID:-}"
  local highest build_number bundle_id
  highest="$(highest_uploaded_build)"
  TEMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/cope-ios-upload.XXXXXX")"

  if [[ -n "$key_id" && -n "$issuer_id" ]]; then
    require_command xcrun

    local ipa_path
    ipa_path="$(find_exported_ipa)"

    local ipa_info="$TEMP_DIR/Info.plist"
    if ! unzip -p "$ipa_path" 'Payload/*.app/Info.plist' > "$ipa_info"; then
      echo "Could not read the app's Info.plist from $ipa_path" >&2
      exit 1
    fi
    bundle_id="$(plist_value "$ipa_info" CFBundleIdentifier || true)"
    build_number="$(plist_value "$ipa_info" CFBundleVersion || true)"
    require_production_bundle "$bundle_id" "$ipa_path"
    require_new_build_number "$build_number" "$highest"

    install_api_key_if_needed "$key_id"

    xcrun altool \
      --upload-app \
      --type ios \
      --file "$ipa_path" \
      --apiKey "$key_id" \
      --apiIssuer "$issuer_id"
    record_uploaded_build "$build_number"
    return
  fi

  require_command xcodebuild

  if [[ ! -d "$ARCHIVE_PATH" ]]; then
    echo "Archive not found at $ARCHIVE_PATH. Run archive first." >&2
    exit 1
  fi

  bundle_id="$(plist_value "$ARCHIVE_PATH/Info.plist" ApplicationProperties:CFBundleIdentifier || true)"
  build_number="$(plist_value "$ARCHIVE_PATH/Info.plist" ApplicationProperties:CFBundleVersion || true)"
  require_production_bundle "$bundle_id" "$ARCHIVE_PATH"
  require_new_build_number "$build_number" "$highest"

  local upload_options upload_path
  upload_options="$TEMP_DIR/ExportOptions.plist"
  upload_path="$EXPORT_PATH/upload"
  cp "$EXPORT_OPTIONS" "$upload_options"
  /usr/libexec/PlistBuddy -c "Set :destination upload" "$upload_options" >/dev/null 2>&1 || \
    /usr/libexec/PlistBuddy -c "Add :destination string upload" "$upload_options" >/dev/null

  local -a extra_args=()
  while IFS= read -r arg; do
    [[ -n "$arg" ]] && extra_args+=("$arg")
  done < <(signing_args)

  reset_export_directory "$upload_path"

  xcodebuild \
    -exportArchive \
    -archivePath "$ARCHIVE_PATH" \
    -exportPath "$upload_path" \
    -exportOptionsPlist "$upload_options" \
    ${extra_args[@]+"${extra_args[@]}"}

  record_uploaded_build "$build_number"
}

main() {
  local command="${1:-}"
  case "$command" in
    validate)
      validate_release_config
      ;;
    archive)
      archive_app
      ;;
    export)
      export_app
      ;;
    upload)
      upload_app
      ;;
    all)
      archive_app
      export_app
      upload_app
      ;;
    -h|--help|help|"")
      usage
      ;;
    *)
      echo "Unknown command: $command" >&2
      usage >&2
      exit 1
      ;;
  esac
}

main "$@"
