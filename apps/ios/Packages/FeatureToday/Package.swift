// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "FeatureToday",
    platforms: [
        .iOS(.v17),
        .macOS(.v14)
    ],
    products: [
        .library(name: "FeatureToday", targets: ["FeatureToday"])
    ],
    dependencies: [
        .package(path: "../DesignSystem"),
        .package(path: "../SwiftPieces")
    ],
    targets: [
        .target(
            name: "FeatureToday",
            dependencies: [
                "DesignSystem",
                // UIKit-backed, so the macOS verification build goes without it.
                .product(name: "SwiftPieces", package: "SwiftPieces", condition: .when(platforms: [.iOS]))
            ],
            exclude: ["Resources/Backgrounds"],
            resources: [
                // Local artwork remains available without a network connection.
                .copy("Resources/Lake")
            ]
        ),
        .testTarget(name: "FeatureTodayTests", dependencies: ["FeatureToday"])
    ]
)
