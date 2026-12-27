# Refreshing the landscape collection

The optional collection gives people a change of scenery while keeping familiar places available. The public files contain art and descriptive labels. Keep feedback, rights evidence, reviewer details and all patient information out of them.

**Suggested ownership.** A product editor curates one or two new pairs every four weeks. A second person from design or accessibility reviews the entire proposed collection, including reused art. A release owner handles the separate service change. Keep well-liked scenes available for people who pinned them. Never choose an image based on a diagnosis, score or time away.

## Prepare a private candidate

Run these commands from the repository root with Node 20 or newer. The [tool](../../scripts/prepare-landscapes.mjs) works offline. It cannot upload, publish, schedule a change or grant approval.

```sh
node scripts/prepare-landscapes.mjs check
node --test scripts/prepare-landscapes.test.mjs
```

The first command checks [the current public files](../../apps/api/public/landscapes/index.json). To check an archived collection instead, supply the directory containing its `index.json`. The tests use temporary files for all writes and cover reuse, withdrawal, private review, expired records, altered files, embedded metadata, malformed inputs and overwrite protection.

Create a private working folder outside the repository, for example `$HOME/COPE-art`. Place `collection.json`, `inlet-day.jpg` and `inlet-night.jpg` together there. Replace both example credit and license strings with the verified public attribution and terms.

```json
{
  "version": 1,
  "scenes": [
    { "reuse": "meadow" },
    { "reuse": "canyon" },
    { "reuse": "orchard" },
    { "reuse": "fjord" },
    { "reuse": "marsh" },
    {
      "id": "inlet",
      "title": "Quiet inlet",
      "description": "A small wooden pier looks out across a sheltered bay toward low hills.",
      "credit": "Replace with the verified public credit",
      "license": "Replace with the verified license",
      "day": "inlet-day.jpg",
      "night": "inlet-night.jpg"
    }
  ]
}
```

**This list replaces the whole collection.** Check the IDs in the current index. Omit a scene only to retire it. Keep its ID when correcting the same scene. Give a different place its own ID. Each `reuse` row copies the original public labels and both verified images from `--base`. Leave off that option when all pairs are new.

```sh
art="$HOME/COPE-art"
node scripts/prepare-landscapes.mjs prepare "$art/collection.json" "$art/candidate-01" \
  --base apps/api/public/landscapes
node scripts/prepare-landscapes.mjs check "$art/candidate-01/landscapes"
```

The parent folder must exist. The candidate folder must be new. If preparation fails, inspect the error and choose a fresh folder for the next attempt. Each candidate contains two separate items.

- **`landscapes/`** is the complete public payload. It contains only `index.json` and JPEGs named by the SHA-256 digest of their original bytes.
- **`review.json`** stays private with the editor. It starts pending, even when every scene came from a previous collection. The catalogue digest binds the review to the exact index, which in turn names each image by digest.

## Review both renditions

1. Look at both images at full size and in a small phone crop. Check that they show the same place, with readable composition in light and dark appearance. Look for distracting text, unexpected symbols, identifiable people or places, signatures and private details. If people or animals appear, inspect their anatomy, including hands, limbs, wings and reflections. Replace questionable images before continuing.
2. Read the title and description aloud. Describe the scene in words that work at both times of day. Avoid promises, health advice and assumptions about how someone feels. Check the artist credit, generation disclosure where applicable, permission for distribution and any expiry date against the underlying rights record.
3. The actual reviewer edits only the private `review.json`. Enter a responsible person or accountable team identifier in `reviewer`, the actual review date in `reviewedOn` and the next deadline in `reviewBy`. Use UTC dates in `YYYY-MM-DD` format. Choose the earlier of the rights deadline and the next editorial review. On that date the record becomes stale.
4. For each pair, set `anatomy` to `checked` after inspection or `not-present` when neither image contains anatomy. Enter a private rights record reference in `rightsReference` and set `licenseChecked` to `true` only after confirmation. Leave `decision` pending if anything is unresolved. The reviewer can set it to `approved` after the checks pass.

```sh
node scripts/prepare-landscapes.mjs review "$art/candidate-01"
```

The command checks completeness, dates and file integrity. It cannot verify a person's identity, rights or artistic judgment. It creates no approval and sends nothing. A failed check means hold the candidate. Regenerate and review a new candidate for any image or label change.

## File requirements

- Supply distinct local day and night JPEGs beside the spec. Start filenames with an ASCII letter or digit and use only letters, digits, spaces, underscores or hyphens before `.jpg` or `.jpeg`. Avoid symlinks, paths and URLs.
- Export flattened 8-bit grayscale or RGB JPEGs at 1200 × 800 when practical. Width must be 900–2048 pixels, height 600–1536 pixels, wider than tall and at most 2:1. Each JPEG must fit in 1 MiB. Bake in orientation, convert to sRGB and strip metadata, thumbnails, comments and location tags. The tool accepts plain JFIF and the specific color-and-dimension EXIF and empty IPTC blocks in the original collection. It checks JPEG structure on every platform. On macOS it also decodes a temporary copy using Apple's built-in `sips`. Confirm actual rendering on iOS before release.
- Use up to 12 unique IDs matching `[a-z][a-z0-9-]{0,30}`. Titles allow 50 Unicode scalars, descriptions 220, credits and licenses 140 each. Public labels must contain visible text without control or formatting characters. The UTF-8 spec and public index each have a 32 KiB limit. Extra fields are rejected.

## Handoff, stale art and withdrawal

Hand the release owner **only the contents of `landscapes/`** through the existing [service release process](COPE-RETURN.md#publishing-landscapes). Keep the previous complete public folder and its separate private record under controlled access. Stage the images before switching the index atomically. Verify a full refresh, pinning and offline return on a test device. No new iOS build is needed to rotate an already enabled feed.

Check deadlines before each release and at each monthly review. An overdue record calls for another review or removal. If a file is unsafe or rights lapse, request withdrawal immediately. To remove every optional scene, prepare and review an explicit `{"version":1,"scenes":[]}` candidate. For rollback, recheck the previous candidate and current rights before restoring its full set. Never overwrite the bytes behind an existing image name.

Publication cannot recall existing copies. With updates enabled, the app normally checks on return after 24 hours and keeps a complete cached set through failed downloads. Offline devices and intermediary caches can retain withdrawn art longer. Escalate urgent removals to the service owner.
