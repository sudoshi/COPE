# DesignSystem

The COPE SwiftUI package provides the shared palette, typography and controls for
the native iPhone app in light and dark appearances.

## What's inside

**Tokens**
- `CopeColor` — semantic palette, light **+** dark, resolved per `ColorScheme`
  (warm paper by day, navy at night, blue primary, clay and amber accents).
- `CopeMood` — the 1–10 red→blue mood scale (colors, words, slider gradient).
- `CopeFont` — Fraunces (serif display) + Figtree (UI), Dynamic-Type aware.
- `CopeRadius` / `CopeSpacing` / `CopeLayout` — shape & spacing.
- `CopeShadow` (`.copeShadow()`), `CopeGradient` (primary, crisis, feature).

**Components**
- `CopeCard` / `.copeCard()`, `FeatureCard` (`.brand` / `.clay`)
- `PrimaryButtonStyle` / `SecondaryButtonStyle` (`.buttonStyle(.copePrimary)`)
- `MoodDial`, `GradientSlider` (`.mood` / `.brand` / `.clay`)
- `ChoiceChip`, `SegmentedChoice`, `StackedOption`
- `MedToggle`, `CopeProgressBar`
- `SafetyButton`, `SettingsRow`

## Choosing a blue

- Use `CopeColor.brandInk` for text on `canvas`, `surface` or `brandSoft`.
- Pair a solid `brand` or `brandInk` selection with `onBrand`. At night the
  fill turns pale blue and the label turns navy.
- Use `.buttonStyle(.copePrimary)` for a white label on a deep blue gradient.
  Use `switchTrack` behind a white switch thumb. In the iPhone app, apply
  `.copeSwitch()` directly to each `Toggle` so forms keep the same track color.
- Keep the ten mood colors independent of the primary tint. The dial uses
  a fixed navy number across the scale.

## Build & test

```bash
cd apps/ios/Packages/DesignSystem
swift build      # type-checks on macOS (verification target)
swift test
```

The package targets iOS 17 and (for `swift build` verification only) macOS 14.

## Fonts

SwiftPM processes the bundled `.ttf` files in [Resources/Fonts](Sources/DesignSystem/Resources/Fonts).
`COPEApp.init()` calls `CopeUI.bootstrap()` before the first view renders. Use
`CopeFont` styles to keep headings and labels responsive to Dynamic Type.
The app includes the [Figtree](OFL-Figtree.txt) and [Fraunces](OFL-Fraunces.txt)
notices under **You → Acknowledgements**.

## Integrating into the app target

The COPE target already links this local package. Maintain the dependency
and font notices in [the XcodeGen specification](../../project.yml). Regenerate
the project from the repository root with `npm run native:ios:generate`.
