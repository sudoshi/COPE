// swift-tools-version: 6.0
import PackageDescription

// The components are NOT in this repository: their licence (MIT + Commons
// Clause) forbids redistributing them on their own. Run
// `npm run native:ios:pieces` to download the pinned files into
// Sources/SwiftPieces/Vendor (gitignored). See scripts/swiftpieces/README.md.
let package = Package(
    name: "SwiftPieces",
    platforms: [.iOS(.v17), .macOS(.v14)],
    products: [.library(name: "SwiftPieces", targets: ["SwiftPieces"])],
    dependencies: [.package(path: "../DesignSystem")],
    targets: [
        .target(
            name: "SwiftPieces",
            dependencies: ["DesignSystem"],
            // Shown in the app: the licence requires its notice to ship with copies.
            resources: [.copy("Vendor/LICENSE")],
            swiftSettings: [.swiftLanguageMode(.v5)]
        )
    ]
)
