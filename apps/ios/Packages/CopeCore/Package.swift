// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "CopeCore",
    platforms: [
        .iOS(.v18),
        .macOS(.v14)
    ],
    products: [
        .library(
            name: "CopeCore",
            targets: ["CopeCore"]
        )
    ],
    targets: [
        .target(
            name: "CopeCore",
            path: "Sources/CopeCore"
        ),
        .testTarget(
            name: "CopeCoreTests",
            dependencies: ["CopeCore"],
            path: "Tests/CopeCoreTests"
        )
    ]
)
