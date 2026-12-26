# COPE iOS dictation

Scope · Native iPhone app · 2026-12-26 · Synthetic data only

The existing internal beta (2612260017) uses keyboard dictation. This change adds a separate in-app microphone. Review the transcript before submitting. Dictation never submits an answer.

## Implementation

- [x] Add a labelled microphone to check-in notes and primary concern. Preserve the check-in length limit.
- [x] Support assessment notes, legacy Today notes and medication instructions without exposing disabled beta features. Leave credentials, phone numbers and dose fields alone.
- [x] Request microphone and speech access only after a tap. Explain each permission in the built app.
- [x] Require local recognition for the current locale. On denial or unavailable recognition, keep typed text and offer typing. Never send audio to COPE or store recordings.
- [x] Append speech without repeating interim results. Keep text editable after stopping. Prevent competing recordings and submission while listening.
- [x] Stop capture on interruption, navigation and backgrounding. Discard callbacks from older sessions.

## Automated checks

- [x] Seven DesignSystem tests passed, including partial replacement, whitespace, empty results, manual edits and Unicode. FeatureToday compiled independently.
- [x] Three iPhone 17 Pro simulator tests passed with a fake speech source. They exercise permission denial, cancellation, immediate microphone closure, final results, timeout and stale callbacks. The timeout is 1.5 seconds.
- [x] All 17 COPE unit tests passed.
- [x] All six synthetic iPhone UI tests passed on iPhone 17 Pro, including typing without permission prompts, retry, relaunch and sign-out.
- [x] Verified the distribution IPA contains both permission descriptions, an opaque 1024 px icon, the correct entitlements and pre-production URL. Verified the signature and matching debug symbols. Apple validation succeeded with the future SDK warning 90725.
- [x] Reran the full app suite after simulator timeouts. The tests now wait for the expected typed text before submitting. The final run has 17 unit and six UI passes, no skips. Local results are in `apps/ios/build/dictation/final.xcresult`.

## Physical iPhone acceptance

Record build, iOS version, device, locale and result. Use fictional text only. Do not attach recordings or personal information.

- [ ] Fresh install. Open intake and check-in without a prompt. Tap Dictate and grant access. Check recording indicator, VoiceOver labels and Stop at large text sizes.
- [ ] Begin with typed text. Speak “I took a walk today.” Stop, edit a word, dictate again, and verify each phrase appears once. Confirm nothing was submitted. Save deliberately and verify after relaunch.
- [ ] Deny microphone and speech access separately. Confirm typing and submission still work. Re-enable in Settings and retry.
- [ ] With a supported language downloaded, test airplane mode. Verify unsupported languages give a typing fallback without uploading audio.
- [ ] Interrupt with a call, disconnect a headset, lock the phone, switch apps and dismiss the form. Confirm the microphone indicator clears, no late edits occur and another session can start.
- [ ] Test silence, a long utterance, rapid start/stop and more than 1,000 UTF-16 units. Confirm the length limit still blocks submission until corrected.
- [ ] Before enabling the full intake and assessment routes, repeat on medication instructions and assessment notes. Verify dictation cannot change the medication dose.

## Distribution

- [x] Approved for internal device testing only. Candidate 0.1.0 (2612260325) targets `https://cope.acumenus.net`. Synthetic accounts only. Physical acceptance remains open.
- [x] Signed IPA SHA-256 is `11ac59fec5c9207bb5117b3b35fa2f79395432535e5da753f57d023d89a6cbd8`.
- [x] Apple accepted the internal testing upload on December 26, 2026. Delivery ID `c4e73fea-889a-4a36-bc6a-ea72d60a574a`. Check TestFlight for current availability.
