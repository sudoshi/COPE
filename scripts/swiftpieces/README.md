# SwiftPieces components

The iOS app uses twelve components from [SwiftPieces](https://github.com/Saivion/SwiftPieces).
Their licence (MIT + Commons Clause) allows shipping them inside an app but not
redistributing the source, so this public repository does not contain them.

**Authorisation note (2026-12-26):** The project owner confirmed direct permission from the
SwiftPieces developer to proceed with using SwiftPieces in COPE. The GPLv3 vs. Commons Clause
compatibility question is resolved for this repository; continue keeping fetched source out of
git and preserving the acknowledgement notice below.

`npm run native:ios:pieces` downloads them from the commit in `pieces.lock`, checks every
SHA-256, and writes them to the gitignored
`apps/ios/Packages/SwiftPieces/Sources/SwiftPieces/Vendor/`. It fails without changing that
folder if anything is missing or differs, and does nothing when the files already match.
`npm run native:ios:generate` runs it first. A fresh checkout needs network access once.

- COPE colours and wrappers live in `CopeStyles.swift` in that package. Use the `.cope` styles;
  do not edit files in `Vendor/`, because the next fetch rejects and replaces them.
- Use `CopeCommitButton`, not `CommitButton`, when the loading state lives in a view model.
- The licence notice is shown in the app under You > Acknowledgements. Keep it there.
- `SignaturePad` and `ActivityHeatmap` are fetched but not used by any screen yet.

To update: change the commit in `pieces.lock`, review the upstream diff and licence, replace the
checksums, then run the iOS tests.
