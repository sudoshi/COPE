# COPE iPhone TestFlight readiness checklist

## Every deployment includes TestFlight

Pair each COPE service deployment with an updated iOS version in TestFlight. Build the web app, API and iPhone app from the same commit. The server follows `main` automatically. The signed iPhone upload is a separate step on the release Mac.

1. Check the latest build and tester groups in App Store Connect. Increment `MARKETING_VERSION` in [the XcodeGen specification](../apps/ios/project.yml) and reserve a higher `COPE_IOS_BUILD_NUMBER`.
2. Archive the exact release commit, export the signed app into a new directory and verify its version, extensions, signature and service URL.
3. Push the release commit. Check CI, the deployed web app, the API health and any changed routes. Upload the matching IPA for internal testing.
4. Record the commit, version, build and verification results together. Confirm that Apple reports `VALID` and `IN_BETA_TESTING` for the exact build before calling deployment complete. Keep tester access unchanged unless a separate change is requested.

## One COPE mark · 0.2.4 (2612272322) · December 28, 2026

The raised blue-and-white C now matches the Home Screen icon throughout COPE. Try Welcome, Today, Care, Insights, Journal, Medications and the widget in light and dark mode. Increase text size and check that Crisis support stays easy to reach.

Please use fictional data only. No one monitors this beta for emergencies.

## Voice input and iPhone icon · 0.2.3 (2612272236) · December 27, 2026

Try the microphone beside a message, private note, journal search or visit topic. Check that stopping leaves editable text and that nothing sends automatically. Review dictated form values before using them. For passwords and access codes, use iPhone Voice Control in Spelling Mode. Look for the new raised white C on the blue icon.

Please use fictional data only. No one monitors this beta for emergencies.

## Blue iPhone theme · 0.2.2 (2612272213) · December 27, 2026

COPE now uses blue for buttons, selections, switches, the app icon and the widget. Try a quick check-in, open Sleep & sounds, and review Care and Settings in both light and dark mode. Check that switch positions and selected answers are easy to see, especially with larger text.

Please use fictional data only. No one monitors this beta for emergencies.

## Crisis support illustration · 0.2.1 (2612271740) · December 27, 2026

Adds offline light and dark COPE-style gentle-hug sketches (`HugDay.jpg` and `HugNight.jpg`) immediately below the urgent 988 contact card on the Crisis support page, keeping urgent actions first while leaving the plan-first safety plan, lock screen and rotating landscape scenes unchanged. Internal beta for fictional entries only; no one monitors this beta for emergencies.

## Redesign candidate · 0.2.0 (2612271656) · December 27, 2026

This is an internal beta for fictional entries. Try a hard day with no scores, pause a draft, explore Sleep and change Scenes. Verify that a shared agenda loses its review after an edit. No one monitors this beta for emergencies.

The [new walkthrough and implementation review](strategy/COPE-RETURN.md) covers the redesigned iOS experience, clinician follow-through, sleep audio and optional artwork. See [verification](strategy/COPE-RETURN.md#verification) for synthetic checks and [clinical and release boundaries](strategy/COPE-RETURN.md#clinical-and-release-boundaries) for the unresolved daily safety mapping, content review, service dependencies and physical-device work. The builds listed below predate these changes.

## Earlier release history

Baseline assessment · 2026-12-25 · main · `bf14884` · **Hold tester invitations**

The next milestone is an invitation-only internal usability beta using synthetic accounts. A tester should be able to install COPE, sign in, complete onboarding, save a fictional check-in, confirm persistence after relaunch and sign out. No real patient information, clinical monitoring or reliance on urgent messaging. External distribution is a separate decision.

## Distribution export · 0.1.0 (2612260017) · 2026-12-26

**Internal TestFlight testing active.** Apple validated and processed the upload on December 26, 2026. The existing internal group has access to all builds. No external submission or new invitations. This resolves the signing failure recorded for build 2612252244.

- [x] Installed the Apple Distribution identity in the login keychain and an active App Store profile for `com.acumenus-cope.app`. Both expire December 26, 2027 UTC.
- [x] Re-exported the development archive with manual distribution signing. Verified the extracted IPA signature, profile, build, pre-production URL, production APNs entitlement and disabled debugger access. The archive executable and dSYM UUIDs match. Push delivery remains unverified.
- [x] Recorded `apps/ios/build/distribution-2612260017/export/COPE.ipa` with SHA-256 `ad704767da52efda465a5ddd7234f26283bcb4e57e55a54d636fdb69b6a76a89`.
- [x] Apple reported `VALID` and `IN_BETA_TESTING`. Verified the compiled opaque 1024 × 1024 icon and retrieved the processed icon from Apple. Delivery ID `ae13ebcf-ca13-44f9-af78-152dc7bdb640`.
- [ ] Upgrade to Xcode 27 and iOS 27 SDK before April 2027 uploads per Apple warning 90725. This build used SDK 26.2.
- [ ] Complete a physical iPhone smoke test through TestFlight using synthetic data before expanding access.

## Development build · 0.1.0 (2612260017) · 2026-12-26

**Ready for installation on the registered development iPhone.** The local IPA is at `apps/ios/build/development-2612260017/export/COPE.ipa`. The build’s `QA/` directory contains package checks, a source manifest, test results and simulator screenshots. The build includes uncommitted changes on top of bf14884.

- [x] Verified 12 pinned SwiftPieces sources and their license. Confirmed the license and bundled fonts in the exported app.
- [x] Passed 17 iOS unit tests and six simulator UI tests with no skips, two DesignSystem tests and the standalone FeatureToday build. Repeat with `TEST_RUNNER_COPE_CAPTURE_FIXTURE_UI=1 bash scripts/ios-beta-test.sh` for synthetic screenshots.
- [x] Reviewed 12 iPhone 17 screenshots and Today in iPhone 16e dark mode with standard and accessibility-large text. Corrected the header and tab bar overlap, improved contrast and retested.
- [x] Verified the extracted IPA signature, Apple Development identity, matching app ID, development entitlements and pre-production URL. One device is included in the profile, which expires June 30, 2027 UTC.
- [ ] Connect the registered iPhone. Install via Xcode Devices and Simulators, launch without Xcode attached, and verify the core journey on pre-production using synthetic data. Only the health endpoint was tested on the remote service.
- [ ] Keep TestFlight distribution separate. This development IPA is for direct installation only.

## Release record

Duplicate this record per build. Check a box only after recording the result against the exact build. For an optional feature, record why it is excluded and evidence that its entry points are hidden. An unchecked required item blocks that gate.

| Field | Record before promotion |
|---|---|
| Candidate | Commit, marketing version, build number, archive date, Xcode and SDK |
| Accountability | Release lead, iOS engineer, QA owner, tester support contact |
| Isolation | `https://cope.acumenus.net` (pre-production) · record test organization, synthetic account IDs and reset owner |
| Evidence | Test run, redacted device results, archive validation, App Store Connect status |
| Decision | Gate, go or hold, unresolved issues, approver, date, next review |
| Recovery | Prior usable build, expiry dates, person authorized to stop testing |

**Sequence** — A–D before upload, E for upload and processing, F before expanding beyond release QA, G only for external testers. H applies throughout testing. These are COPE release decisions. Apple distribution requirements are linked separately below.

### Baseline evidence to repeat on the candidate

- [x] Development simulator build and nine COPETests unit tests passed during the baseline audit.
- [x] Release configuration validator passed. Local tools reported Xcode 26.3 and iOS SDK 26.2.

### Development evidence · working tree based on bf14884

Run `bash scripts/ios-beta-test.sh` from the repository root on a dedicated iPhone 17 simulator. Set `COPE_SIMULATOR_DESTINATION` to select another simulator. The script starts [synthetic fixtures](../scripts/ios-beta-fixture.mjs) on loopback port 38421, injects one submission failure and stops the service on exit. It regenerates the Xcode project and uses the development bundle. Do not point this suite at real accounts. The test server uses in-memory synthetic state. It does not cover deployment, real database triggers, production delivery, or signed installation.

**2026-12-25 · Local verification** — The unsigned arm64 Release build succeeded for generic iOS with SDK 26.2. Its Info.plist includes `com.acumenus-cope.app`, iOS 18.0 minimum, AppIcon and pre-production host `https://cope.acumenus.net`. Fraunces and Figtree are present. No remote notification background mode or debug sign-in environment keys were found in the inspected package. This plain build has project build number 1. Do not distribute it. The numbered archive helper is required for the candidate.

**Test results** — 17 app unit tests, 6 iPhone 17 simulator UI tests and 2 DesignSystem package tests passed. No UI cases skipped. The suite exercised both check-in buttons, a forced submit failure and successful retry, persisted results after relaunch without auto-login, care resource visibility, sign-out, missing consent, intake, manual login and registration fields. Run `swift test --package-path apps/ios/Packages/DesignSystem` for the separate package tests.

**Local archive 0.1.0 (2612252244)** — Xcode archived the working tree on 2026-12-25 at `apps/ios/build/testflight-2612252244/COPE.xcarchive`. The signature passed local verification. The archive contains `com.acumenus-cope.app` and the selected pre-production endpoint. Archive entitlements are development APNs and debugger access. App Store Connect export with provisioning updates disabled failed because Xcode could not find an iOS Distribution signing certificate. No IPA was exported or uploaded. See the successful distribution export for build 2612260017 above. Rebuild and retest if the source changes.

**Distribution hold** — No physical iPhone was listed during verification. Verify synthetic account access and test-only notification routing on the approved pre-production service before distribution. The legacy staging scheme uses a different bundle ID. A local fixture pass does not verify the deployed API, clinical alerts or data isolation.

Checked engineering items below indicate source and simulator evidence. Repeat the applicable checks against a named candidate before promoting it. The app scopes credentials by endpoint, so existing installations using the old Keychain account need to sign in again.
- [ ] Record physical-device results, signed Release archive, Apple processing and actual TestFlight installation. Local tests alone cannot establish these.

## A · Release lead — isolate the beta

Local Xcode archives for 0.1.0 builds `2607021852` (July 2) and `2607031006` (July 3, 2026) record “Uploaded to Apple”. Both used `https://cope.acumenus.net` and are beyond the 90-day window. Local records do not establish processing, distribution or current tester access.

- [ ] Before uploading, check App Store Connect for newer builds, existing internal and external groups, testers, public links and automatic distribution. Record the highest build for this version and restrict the next release to the intended audience.

- [ ] Decide whether this build will ever be used externally. Choose TestFlight Internal Only only for a permanently internal build. Disable automatic distribution to existing groups until QA approves.
- [ ] Confirm the intended app record in App Store Connect. Repository values are team `TKXPY255A2`, app ID `6785638840`, bundle `com.acumenus-cope.app`, marketing version `0.1.0`, iPhone only, iOS 18.0 minimum.
- [x] The project owner confirmed that `https://cope.acumenus.net` is pre-production and selected it for TestFlight. Keep `COPE Production` / `Release` in [project.yml](../apps/ios/project.yml) for the existing app record. The Apple distribution scheme and APNs environment are independent of the server’s operational role.
- [x] On 2026-12-25 (Eastern), HTTPS GET `/health` returned HTTP 200, API version 0.96.1 and database connected. The release configuration validator passed. Recheck before distribution. This probe does not establish authenticated workflow readiness.
- [ ] Keep signing identity aligned with the selected app record. Staging uses `com.cope.app.staging` and development APNs. Changing the scheme alone will not produce a compatible production-record upload.
- [ ] Inspect the final bundled `COPEAPIBaseURL` and verify requests from an iPhone off the developer network. Reject localhost, missing configuration, debug overrides, certificate errors and unintended redirects. [AppConfiguration.swift](../apps/ios/COPE/Sources/COPEApp/AppConfiguration.swift) currently falls back to localhost.
- [ ] Prepare separate synthetic accounts for new user, returning user, incomplete consent, pending assessments, empty history and populated history. Provide a reset procedure and a second account for isolation tests. Deliver credentials privately.
- [ ] Route test notifications and escalations only to designated test recipients. Confirm no real care team receives them. Document the tester support channel and expected response time.
- [x] Show a visible synthetic-data notice at entry. Tell testers to use fictional answers and that nobody monitors this build for urgent needs.

## B · iOS engineering — required patient journey

### B1 · Identity, consent and account separation

- [ ] Fresh install opens Welcome. Existing-user sign-in and invite registration reach the correct screens. Exercise valid, expired, malformed and previously redeemed `cope:` invites with the app closed and foregrounded.
- [x] The one-tap demo and credentials were removed from [LoginView.swift](../apps/ios/COPE/Sources/COPEApp/LoginView.swift). UI tests check that the shortcut is absent. Fixture credentials exist only in development tests and the local fixture.
- [ ] Verify invalid credentials, lost connectivity, expired sessions, refresh failures and any enabled second-factor challenge. Each yields a recoverable screen with no previous user's information.
- [ ] Restore consent and intake routing in the default [RootView.swift](../apps/ios/COPE/Sources/COPEApp/RootView.swift) flow. Exercise missing, declined, accepted and unavailable consent records. Verify acceptance survives relaunch and incomplete intake resumes correctly.
- [ ] Ensure a restored session with missing profile can retry or sign out. Never strand the tester on an indefinite loading screen.
- [ ] Connect an accessible Sign Out action in the current [ProfileView.swift](../apps/ios/Packages/FeatureToday/Sources/FeatureToday/ProfileView.swift) to session cleanup. Exercise online and offline sign-out, including pending drafts.
- [ ] Sign in as A, create a draft, sign out, force quit and sign in as B. Verify no tokens, drafts, cached plan, history, notification destination or queued operation from A appears or uploads as B. Repeat after reinstall.

### B2 · Replace sample clinical content

- [x] Trace all authenticated models from [AuthenticatedHomeView.swift](../apps/ios/COPE/Sources/COPEApp/AuthenticatedHomeView.swift) through [MainShellView.swift](../apps/ios/Packages/FeatureToday/Sources/FeatureToday/MainShellView.swift). Remove sample defaults and sample-derived fields from the released path.
- [ ] For Today, Profile, medication, journal and safety views test slow, empty, error, offline and populated responses. Show loading, accurate empty states, retry or clearly dated same-account cached data.
- [ ] Confirm fictional clinicians, contacts, medication schedules, streaks, conversations and personalized coping instructions never appear as a tester's records. Inspect one failed load after a successful account switch.
- [ ] Remove preview launch switches, QA submissions, onboarding replay shortcuts and misleading privacy or delivery claims from the reachable Release experience. Display the actual bundle version and build.

### B3 · Daily check-in and recovery

- [x] Both Today → Begin and the floating button present the same [check-in](../apps/ios/Packages/FeatureToday/Sources/FeatureToday/MainShellView.swift). The simulator regression exercises separate synthetic accounts, an injected submit failure, retry and restoration. Repeat on the distributed build.
- [x] The beta sends mood, sleep duration, anxiety, optional safety response and notes. The supported path omits feelings, sleep quality, energy, anhedonia, body regions, mania and triggers. See [payload tests](../apps/ios/COPE/Tests/COPEApp/EntryMappingTests.swift).
- [ ] Use distinctive synthetic answers. Verify every displayed answer round-trips, including zero, skipped optional items, Unicode and edited responses. Confirm the correct local calendar day around midnight and across a time-zone change.
- [x] Replace suppressed save and submit errors. Show separate draft, pending, submitted and failed states. Display completion only after server confirmation.
- [x] [PatientHomeStore](../apps/ios/COPE/Sources/COPEApp/AuthenticatedHomeView.swift) saves a per-account encrypted pending draft before the network request. Recovery requires explicit review and retry. The original entry date survives midnight. Answers before the first submission attempt are held in memory only.
- [ ] Interrupt before save, between save and submission, and after server acceptance before response. Double-tap submit, terminate and reopen, restore connectivity. Verify one submitted entry, no duplicate and correct Today status.
- [ ] Verify a returning tester can retrieve the saved result after fresh authentication. Capture only redacted synthetic evidence.

### B4 · Safety and communication boundaries

- [ ] Keep a reachable offline crisis-resource screen. Verify links and confirmation behavior without placing a real call or sending a real text. Verify large text and VoiceOver on this screen.
- [x] Replace the sample [safety plan](../apps/ios/Packages/FeatureToday/Sources/FeatureToday/Models/SafetyPlanModel.swift) with the signed-in account's plan or an explicit unavailable state. Never substitute a fictional contact or plan.
- [ ] For a synthetic positive safety response, verify immediate on-device guidance during success, offline, timeout and failed submission. Distinguish local guidance from a received or acknowledged alert.
- [ ] **Known blocker for monitored testing** — baseline integration produced two critical records and zero live worker events. Require a witnessed synthetic iPhone-to-test-recipient delivery and acknowledgement before enabling monitored workflows. Otherwise disable those workflows and remove claims of monitoring, delivery or response.
- [x] Verify the beta cannot be mistaken for a care channel. Hide the sample conversation and static composer unless real test-only send, receipt, retry, recipient identity and response expectations are verified.

## C · Feature scope — complete or hide each item

Record one decision per row. These features do not all have to ship in this internal build. Check navigation, Today tasks, sheets, deep links and notification entry points after exclusion.

- [x] **Assessments deferred** — the active dashboard no longer links to the default PHQ-9 screen. Require assignment-specific routing, scoring, safety branches, submission and reloading before restoring the entry point.
- [x] **Medication deferred** — removed from beta navigation and intake. Verify medication history and persisted logging before restoring.
- [x] **Journal deferred** — the current profile hides the editor, listing and voice controls. Check-in notes remain a separate field.
- [x] **Insights and pre-visit deferred** — no tab or Today task opens these sample views.
- [x] **Notifications deferred** — no enrollment UI or reminder setup in this flow. Removed remote-notification background mode. Native APNs tokens still need a compatible sender before enablement. Check distribution entitlements separately.
- [x] **Biometrics deferred** — the app opens the first-run welcome flow. The simulator test checks that the unlock action is absent. Require a Face ID purpose string, protected session access and device testing before enabling.
- [x] **HealthKit and passive sensing deferred** — no entry points in the beta profile.

## D · QA and release engineering — before upload

### D1 · Privacy, capabilities and packaging

- [ ] Inspect the archived Info.plist, not only [the source plist](../apps/ios/COPE/Resources/Info.plist). Verify display name, URL scheme, launch screen, device family, minimum OS, portrait layout, icons and purpose strings for every reachable permission.
- [ ] Generate Xcode's privacy report. Inventory app and package data collection, required-reason API usage and third-party SDK manifests. No tracked iOS PrivacyInfo.xcprivacy was found at baseline. Add declarations where applicable and clear validation findings. See [Apple privacy manifests](https://developer.apple.com/documentation/bundleresources/privacy-manifest-files).
- [ ] Review the actual encryption implementation and dependencies against [Apple export compliance](https://developer.apple.com/help/app-store-connect/manage-app-information/overview-of-export-compliance/). Confirm the current `ITSAppUsesNonExemptEncryption=false` answer or correct it and supply required documentation.
- [ ] Verify signing capabilities match [COPE.entitlements](../apps/ios/COPE/Resources/COPE.entitlements). If push is enabled, check production APNs in the distribution-signed app. Justify remote-notification background mode or remove it if unused.
- [ ] Inspect device console, crash logs, app-switcher snapshots, local files and backups using synthetic data. No bearer tokens, invite codes, journal text, answers or other personal information should leak into diagnostics or previews.
- [ ] Check app icon at install and launch, packaged fonts and assets, and absence of private keys, test data files, developer configuration and unnecessary resources in the archive.

### D2 · Repeatable checks

From the repository root on a Mac with Xcode, XcodeGen, Node and the intended simulator runtime installed, run each step and record its exit status. The npm build and test scripts regenerate the Xcode project. Make durable configuration changes in [project.yml](../apps/ios/project.yml).

```bash
git status --short
git rev-parse HEAD
xcodebuild -version
xcrun --sdk iphoneos --show-sdk-version
xcodegen --version
xcrun simctl list devices available
bash -n scripts/ios-testflight.sh
npm run native:ios:release:check
npm run native:ios:build
npm run native:ios:test
```

- [ ] Confirm the current [Apple upload minimums](https://developer.apple.com/news/upcoming-requirements/). The checked requirement is Xcode 26 or later with iOS 26 SDK or later. The iOS 18 deployment target is a separate setting.
- [ ] Use the configured iPhone 17 simulator or specify an installed device UDID in an equivalent xcodebuild invocation. Preserve the test result bundle, failures and skipped tests.
- [x] [UI tests](../apps/ios/COPE/UITests/COPEUITests.swift) now start at Welcome and use opt-in fixture credentials. Use the loopback suite below to include the authenticated tests.
- [ ] Add regression tests for consent gating, default home submission, failure recovery, sample-free loading, sign-out isolation and assessment selection. Exercise the active FeatureToday path alongside older view models.
- [ ] Run package tests for DesignSystem and FeatureToday where available. Verify release-only compilation, absence of DEBUG behavior and any warnings affecting signing, privacy or launch.
- [ ] On physical iPhones test the oldest supported iOS 18 configuration and current iOS, including a compact screen and a Face ID device. Record hardware, OS, account, build, expected result, actual result and evidence.
- [ ] Repeat the core journey with dark and light appearance, largest accessibility text, VoiceOver, Reduce Motion, keyboard visible and poor connectivity. Check focus order, controls obscured by keyboard, contrast and the ability to dismiss every modal.
- [ ] Exercise background/foreground, lock/unlock, process termination, cold launch, Wi-Fi to cellular and airplane mode. Confirm no crashes, stuck loading states, unexpected submissions or cross-account display.

### D3 · Sign and validate one candidate

- [ ] Confirm active Apple Developer team membership, agreements, App Store Connect access, app record, explicit App ID, distribution certificate and provisioning profile. Match [release.json](../apps/ios/Config/release.json), [ExportOptions.plist](../apps/ios/ExportOptions.plist) and Xcode. Local configuration validation does not authenticate to Apple.
- [ ] Select an authorized Xcode account or protected App Store Connect key. The script reads `APP_STORE_CONNECT_API_KEY_ID`, `APP_STORE_CONNECT_API_ISSUER_ID` and optionally `APP_STORE_CONNECT_API_KEY_PATH`. Never commit or paste credentials. The upload helper copies a custom key into the user's private key directory. Check retention and avoid a source/destination collision.
- [ ] Inspect `COPE_IOS_SCHEME`, `COPE_IOS_CONFIGURATION`, archive/export overrides and provisioning settings. Expected defaults are `COPE Production` and `Release`. Only enable provisioning updates for the intended team.
- [ ] The npm archive and export commands delegate to [the release helper](../scripts/ios-testflight.sh). It checks the bundle and local upload history. Confirm newer uploads from other Macs in App Store Connect.
- [ ] Reserve a unique build number higher than the last accepted build for this version. The helper defaults to a minute-resolution timestamp. Set `COPE_IOS_BUILD_NUMBER` explicitly for reproducibility and avoid collisions. Export does not manage version numbers.
- [ ] Choose dedicated candidate paths. The release helper checks export directory contents and replaces eligible export output. Keep previous artifacts and evidence outside these directories.
- [ ] Archive and export with the same environment in one shell. Stop if any command fails. Preserve the archive, dSYMs, IPA checksum and validation output privately.

```bash
# Set COPE_IOS_BUILD_NUMBER to the reserved numeric value before running.
(
  set -eu
  : "${COPE_IOS_BUILD_NUMBER:?Reserve and export the build number first}"
  case "$COPE_IOS_BUILD_NUMBER" in *[!0-9]*) exit 1 ;; esac
  export COPE_IOS_BUILD_NUMBER
  export COPE_IOS_SCHEME='COPE Production' COPE_IOS_CONFIGURATION=Release
  candidate="$PWD/apps/ios/build/testflight-$COPE_IOS_BUILD_NUMBER"
  mkdir -p "$PWD/apps/ios/build"
  mkdir "$candidate"
  export COPE_IOS_ARCHIVE_PATH="$candidate/COPE.xcarchive"
  export COPE_IOS_EXPORT_PATH="$candidate/export"
  bash scripts/ios-testflight.sh archive
  bash scripts/ios-testflight.sh export
  app="$COPE_IOS_ARCHIVE_PATH/Products/Applications/COPE.app"
  plutil -p "$app/Info.plist"
  codesign --verify --deep --strict "$app"
  codesign -d --entitlements :- "$app"
  shasum -a 256 "$COPE_IOS_EXPORT_PATH"/*.ipa
)
```

- [ ] Inspect the exported IPA separately after re-signing. Confirm identity, version/build, endpoint, expected entitlements, no debugger entitlement, valid signature and matching symbols. Validate the selected archive with Xcode Organizer. Resolve errors and document warning dispositions.
- [ ] Record the go/hold decision for upload. Do not use `npm run native:ios:testflight` for validation. It runs archive, export **and upload**.

## E · Release lead — upload and process

- [ ] Upload only the approved candidate. In Organizer open the exact saved archive and select the intended distribution mode. Alternatively use the script below with API-key authentication only. Pick one method. The API-key branch requires exactly one IPA, while the Xcode account branch exports from the archive for upload. Use Organizer if an Internal Only restriction is intended.
- [ ] The Xcode-account upload path uses a temporary directory with exit cleanup. Claude reported two simulated retries among 29 stub checks. Validate a real upload only after the release decision.
- [ ] Confirm the build number matches the approved record. The archive example uses a subshell, so explicitly reselect the paths here. This command sends a build to Apple.

```bash
(
  set -eu
  : "${COPE_IOS_BUILD_NUMBER:?Set the approved build number}"
  case "$COPE_IOS_BUILD_NUMBER" in *[!0-9]*) exit 1 ;; esac
  : "${APP_STORE_CONNECT_API_KEY_ID:?Use Organizer for Xcode-account uploads}"
  : "${APP_STORE_CONNECT_API_ISSUER_ID:?API issuer required}"
  candidate="$PWD/apps/ios/build/testflight-$COPE_IOS_BUILD_NUMBER"
  export COPE_IOS_ARCHIVE_PATH="$candidate/COPE.xcarchive"
  export COPE_IOS_EXPORT_PATH="$candidate/export"
  test -d "$COPE_IOS_ARCHIVE_PATH"
  set -- "$COPE_IOS_EXPORT_PATH"/*.ipa
  test "$#" -eq 1 && test -f "$1" || exit 1
  bash scripts/ios-testflight.sh upload
)
```

- [ ] Wait for processing in App Store Connect → COPE → TestFlight → iOS. Verify build, version, app identity and distribution eligibility. Address Missing Compliance, Invalid Binary and any email warnings before assigning testers.
- [ ] Record processing status, expiry date and symbol availability. Confirm the intended QA group is the only initial audience.

## F · Internal TestFlight acceptance

- [ ] Create a restricted internal QA group with eligible App Store Connect users who have app access. Add the exact processed build manually. Use [Apple's internal testing instructions](https://developer.apple.com/help/app-store-connect/test-a-beta-version/add-internal-testers/).
- [ ] Enter support contact and build-specific What to Test notes. Send synthetic credentials through the approved private channel. Use the template below only after confirming it matches the build.
- [ ] Have release QA accept an invitation and install via TestFlight on an iPhone without Xcode attached. Verify icon, launch, correct build, network host and account before entering any answers.
- [ ] Complete the following smoke test on the distributed binary. Repeat after upgrading from the prior beta when available. If no compatible prior installation remains, record the gap and repeat on the next candidate.

| Test | Pass condition |
|---|---|
| Fresh install and invite | Correct welcome, account and consent state |
| Today → Begin and relaunch | One persisted entry, exact synthetic values and correct date |
| Floating check-in button and relaunch | Same result on a second fresh account |
| Offline interruption | Truthful pending or failure state and successful recovery |
| Safety access | Verified resources available offline, no invented care plan |
| Account switch | No prior data, caches or queued actions |
| Optional enabled features | Each included C item works on the distributed build |
| Update in place | Expected session and draft behavior, no duplicate upload |
| Feedback | One redacted report reaches the support owner with build details |

- [ ] Approve wider internal invitations only after all applicable smoke rows pass. Require zero unresolved crashes on the core journey, data loss, account leaks, misleading safety behavior or broken sign-in. Document lesser defects, owners and workarounds.

### Suggested What to Test

> This is a usability test with fictional data. Use only the assigned test account and fictional answers. Do not enter personal health information. Nobody monitors this build for urgent needs.
>
> Sign in, complete onboarding and save one fictional daily check-in. Close and reopen COPE and check that the answers survived. Try updating the same day’s entry in airplane mode. Reconnect, retry and tell us what happened. Find the safety resources without placing a call or sending a message. Sign out.
>
> Send feedback in TestFlight with your iPhone model, iOS version, build number, steps and expected result. Remove names, answers and credentials from screenshots.

## G · Optional external usability beta

- [ ] Require a documented internal pass. Confirm the build was not marked Internal Only. Create an internal group before the external group. Start with named email invitations and keep public links disabled.
- [ ] Complete [TestFlight test information](https://developer.apple.com/help/app-store-connect/test-a-beta-version/provide-test-information/) including beta description, feedback email, review contact, applicable privacy and support URLs, supported locales and accurate feature limitations.
- [ ] Provide a dedicated synthetic review account through App Store Connect review fields. Verify access from outside the team network with no dependence on a developer's phone, expiring invitation or private VPN. Include steps for onboarding, account reset and optional permissions.
- [ ] Submit the selected build for [TestFlight App Review](https://developer.apple.com/help/app-store-connect/test-a-beta-version/invite-external-testers/). Allow for full review of the first submitted build. Resolve reviewer feedback and wait for approval before inviting external testers.
- [ ] Reconfirm support coverage, tester instructions and data isolation. Invite a small named group first. Confirm an external tester can install and complete the same smoke test before expanding.

## H · Support, stop conditions and closeout

- [ ] Assign daily feedback and crash triage while testing. Track issue ID, build, device, OS, redacted reproduction steps, severity, owner, fix build and retest result.
- [ ] Stop expansion immediately for account crossover, real data exposure, fictional clinical information, lost submissions, misleading safety behavior or a blocking crash. Notify the release lead and support owner. Disable affected test access and expire the affected build when needed. Pausing invites alone does not protect existing installations.
- [ ] Preserve redacted evidence. Identify a compatible, unexpired previous build or issue a higher-numbered replacement. Verify data compatibility before recommending any downgrade. Repeat affected gates and the full smoke test.
- [ ] Track the [90-day TestFlight window](https://developer.apple.com/help/app-store-connect/test-a-beta-version/testflight-overview/). Schedule replacement or expiration before the deadline. Revoke test credentials, clear synthetic records per the agreed plan and record the closeout decision.
- [ ] Keep any real-patient pilot outside this approval. Require a separate documented decision on clinical validation, privacy, monitoring and response procedures before changing the audience or data policy.
