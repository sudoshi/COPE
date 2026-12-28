import CoreGraphics
import DesignSystem
import ImageIO
import SwiftUI
import UniformTypeIdentifiers
import XCTest
@testable import FeatureToday

final class CrisisSupportArtTests: XCTestCase {
    func testOfflineCrisisHugEditionsAreBundledDistinctMetadataFreeAndStayOutOfRotatingLandscapes() throws {
        let dayURL = try XCTUnwrap(CrisisSupportArt.fileURL(dark: false))
        let nightURL = try XCTUnwrap(CrisisSupportArt.fileURL(dark: true))
        XCTAssertNotEqual(dayURL, nightURL)
        XCTAssertTrue(dayURL.isFileURL)
        XCTAssertTrue(nightURL.isFileURL)
        XCTAssertTrue(FileManager.default.fileExists(atPath: dayURL.path))
        XCTAssertTrue(FileManager.default.fileExists(atPath: nightURL.path))

        // Crisis support illustration is dedicated to Crisis support, never mixed into rotating landscapes.
        let landscapePaths = Set(Landscape.bundled.flatMap { [$0.file(dark: false)?.path, $0.file(dark: true)?.path] }.compactMap { $0 })
        XCTAssertEqual(landscapePaths.count, 10)
        XCTAssertFalse(landscapePaths.contains(dayURL.path))
        XCTAssertFalse(landscapePaths.contains(nightURL.path))

        // FeatureToday carries 12 Lake/ JPEGs (5 day/night landscape pairs + HugDay + HugNight), bringing COPE.app to 16 JPEGs with the 4 Sleep room scenes.
        let bundledLakeJPEGs = Bundle.module.urls(forResourcesWithExtension: "jpg", subdirectory: "Lake") ?? []
        XCTAssertEqual(bundledLakeJPEGs.count, 12)

        for (dark, url) in [(false, dayURL), (true, nightURL)] {
            let bytes = try Data(contentsOf: url)
            XCTAssertLessThanOrEqual(bytes.count, 1_048_576, "Offline JPEG must stay under 1 MiB")

            let source = try XCTUnwrap(CGImageSourceCreateWithURL(url as CFURL, nil))
            let props = (CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any]) ?? [:]
            XCTAssertNil(props[kCGImagePropertyGPSDictionary], "Must carry no GPS metadata")

            let image = try XCTUnwrap(CrisisSupportArt.decodeImage(dark: dark))
            XCTAssertEqual(image.width, 1_248)
            XCTAssertEqual(image.height, 832)
        }

        XCTAssertFalse(CrisisSupportArt.credit.isEmpty)
        XCTAssertFalse(CrisisSupportArt.license.isEmpty)
    }

    func testLightAndDarkEditionsMatchAppearanceLuminanceAndMaintainInternalContrast() throws {
        let day = try XCTUnwrap(CrisisSupportArt.decodeImage(dark: false))
        let night = try XCTUnwrap(CrisisSupportArt.decodeImage(dark: true))

        let dayStats = try luminanceStats(of: day)
        let nightStats = try luminanceStats(of: night)

        // Daylight paper margin is warm light ivory; dark-mode paper margin is low-glare deep pine.
        XCTAssertGreaterThan(dayStats.marginLuminance, 0.78)
        XCTAssertLessThan(nightStats.marginLuminance, 0.08)
        XCTAssertGreaterThan(dayStats.meanLuminance, nightStats.meanLuminance + 0.50)

        // Both sketches maintain strong line/wash-to-paper internal contrast (>= 10:1).
        XCTAssertGreaterThanOrEqual(dayStats.spanContrast, 10.0)
        XCTAssertGreaterThanOrEqual(nightStats.spanContrast, 10.0)
    }

    func testPlanFirstGatePreservesPlanFirstModeUnchanged() {
        XCTAssertFalse(SafetyPlanView.isPlanFirst(startWithPlan: false, hasPersonalPlan: false))
        XCTAssertFalse(SafetyPlanView.isPlanFirst(startWithPlan: false, hasPersonalPlan: true))
        // Without a personal safety plan, even startWithPlan=true falls back to Crisis support.
        XCTAssertFalse(SafetyPlanView.isPlanFirst(startWithPlan: true, hasPersonalPlan: false))
        // When opening "My safety plan" directly with a personal plan present, planFirst stays true.
        XCTAssertTrue(SafetyPlanView.isPlanFirst(startWithPlan: true, hasPersonalPlan: true))
    }

    @MainActor
    func testUnscrolledSupportPagePreviewsKeepUrgentActionsFirstAndNeverActivateContacts() throws {
        CopeFonts.registerIfNeeded()

        var activatedURLs: [URL] = []
        let guardOpenURL = OpenURLAction { url in
            activatedURLs.append(url)
            return .discarded
        }

        func renderPreview<V: View>(
            _ view: V,
            size: CGSize,
            scheme: ColorScheme,
            typeSize: DynamicTypeSize = .large,
            exportName: String? = nil
        ) throws -> CGImage {
            let hosted = view
                .frame(width: size.width, height: size.height)
                .environment(\.colorScheme, scheme)
                .environment(\.dynamicTypeSize, typeSize)
                .environment(\.openURL, guardOpenURL)
            let renderer = ImageRenderer(content: hosted)
            renderer.scale = 2.0
            renderer.proposedSize = ProposedViewSize(size)
            let cgImage = try XCTUnwrap(renderer.cgImage)

            if ProcessInfo.processInfo.environment["COPE_RENDER_CRISIS_PREVIEW"] == "1",
               let exportName {
                let outURL = URL(fileURLWithPath: "/tmp/\(exportName).png")
                if let dest = CGImageDestinationCreateWithURL(outURL as CFURL, UTType.png.identifier as CFString, 1, nil) {
                    CGImageDestinationAddImage(dest, cgImage, nil)
                    _ = CGImageDestinationFinalize(dest)
                }
            }
            return cgImage
        }

        // Unscrolled layout previews of the real SafetyPlanView at small-phone width (375×667) in light/dark,
        // plus an expanded 375×960 unscrolled preview canvas for .accessibility2 stacked controls.
        let smallLight = try renderPreview(
            SafetyPlanView(startWithPlan: false, unscrolledPreview: true),
            size: CGSize(width: 375, height: 667),
            scheme: .light,
            exportName: "crisis-preview-small-light"
        )
        let smallDark = try renderPreview(
            SafetyPlanView(startWithPlan: false, unscrolledPreview: true),
            size: CGSize(width: 375, height: 667),
            scheme: .dark,
            exportName: "crisis-preview-small-dark"
        )
        let smallLargeText = try renderPreview(
            SafetyPlanView(startWithPlan: false, unscrolledPreview: true),
            size: CGSize(width: 375, height: 960),
            scheme: .light,
            typeSize: .accessibility2,
            exportName: "crisis-preview-small-ax2"
        )

        // Unscrolled layout previews at regular-phone dimensions (393×852) in light and dark.
        let regularLight = try renderPreview(
            SafetyPlanView(startWithPlan: false, unscrolledPreview: true),
            size: CGSize(width: 393, height: 852),
            scheme: .light,
            exportName: "crisis-preview-regular-light"
        )
        let regularDark = try renderPreview(
            SafetyPlanView(startWithPlan: false, unscrolledPreview: true),
            size: CGSize(width: 393, height: 852),
            scheme: .dark,
            exportName: "crisis-preview-regular-dark"
        )

        // Plan-first preview stays unchanged when personalSafetyPlan is provided.
        let planFirst = try renderPreview(
            SafetyPlanView(startWithPlan: true, unscrolledPreview: true)
                .environment(\.personalSafetyPlan, {
                    AnyView(Text("Personal safety plan body"))
                }),
            size: CGSize(width: 393, height: 852),
            scheme: .light,
            exportName: "crisis-preview-plan-first"
        )

        XCTAssertEqual(smallLight.width, 750)
        XCTAssertEqual(smallLight.height, 1_334)
        XCTAssertEqual(regularLight.width, 786)
        XCTAssertEqual(regularLight.height, 1_704)
        XCTAssertGreaterThan(smallDark.width, 0)
        XCTAssertGreaterThan(smallLargeText.width, 0)
        XCTAssertGreaterThan(regularDark.width, 0)
        XCTAssertGreaterThan(planFirst.width, 0)

        // Verify urgent action band appears above the hug sketch band on both small and regular phones
        for frame in [smallLight, regularLight] {
            let bands = try verticalFeatureBands(of: frame)
            let firstActionY = try XCTUnwrap(bands.firstActionY, "Urgent 988 action button must render in viewport")
            let artBandY = try XCTUnwrap(bands.firstWarmIllustrationY, "Gentle-hug sketch must render in viewport")
            XCTAssertLessThan(firstActionY, artBandY, "Urgent 988 actions must stay above the gentle-hug sketch")
        }

        // Verify plan-first view renders only its top header Crisis support button (y < 140px) and omits the hug sketch
        let planFirstBands = try verticalFeatureBands(of: planFirst)
        XCTAssertLessThan(try XCTUnwrap(planFirstBands.firstActionY), 140)
        XCTAssertNil(planFirstBands.firstWarmIllustrationY, "Plan-first view must not inject Crisis support hug sketch")

        // Never activate tel:988, sms:988, or sms:741741
        XCTAssertTrue(activatedURLs.isEmpty, "Rendering and layout checks must never activate crisis contact URLs")
    }

    /// Scans rendered 2x light-mode pixels for the action color in the rendered support row
    /// and the sun-peach cardigan/halo wash inside the hug sketch (`R - B > 38` below the card).
    private func verticalFeatureBands(of image: CGImage) throws -> (firstActionY: Int?, firstWarmIllustrationY: Int?) {
        let width = image.width
        let height = image.height
        let space = try XCTUnwrap(CGColorSpace(name: CGColorSpace.sRGB))
        var pixels = [UInt8](repeating: 0, count: width * height * 4)
        let context = try XCTUnwrap(CGContext(
            data: &pixels,
            width: width,
            height: height,
            bitsPerComponent: 8,
            bytesPerRow: width * 4,
            space: space,
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        ))
        context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))

        var environment = EnvironmentValues()
        environment.colorScheme = .light
        let color = CopeColor.brandInk.resolve(in: environment)
        let target = [color.red, color.green, color.blue].map { Int(($0 * 255).rounded()) }
        var firstActionY: Int?
        var lastActionY = 0

        for y in stride(from: 0, to: height, by: 2) {
            var actionPixels = 0
            for x in stride(from: width / 6, to: (width * 5) / 6, by: 4) {
                let idx = (y * width + x) * 4
                let r = Int(pixels[idx])
                let g = Int(pixels[idx + 1])
                let b = Int(pixels[idx + 2])
                // Allow a few sRGB levels for rasterization and antialiasing.
                if abs(r - target[0]) <= 12 && abs(g - target[1]) <= 12 && abs(b - target[2]) <= 12 {
                    actionPixels += 1
                }
            }
            if actionPixels >= 12 {
                if firstActionY == nil { firstActionY = y }
                lastActionY = y
            }
        }

        var firstWarmIllustrationY: Int?
        if lastActionY > 0 {
            for y in stride(from: lastActionY + 8, to: height, by: 2) {
                var warmInkPixels = 0
                for x in stride(from: width / 5, to: (width * 4) / 5, by: 3) {
                    let idx = (y * width + x) * 4
                    let r = Int(pixels[idx])
                    let g = Int(pixels[idx + 1])
                    let b = Int(pixels[idx + 2])
                    // Antialiased navy text on paper can also have G > R. Only the
                    // sea-glass sweater has more green than both red and blue.
                    let isApricotSketch = r > 175 && g > 110 && g < 195 && (r - b) > 38
                    let isSeaGlassSweater = r > 70 && r < 145 && g > 115 && g < 175
                        && b > 105 && b < 165 && (g - r) > 15 && g > b
                    if isApricotSketch || isSeaGlassSweater {
                        warmInkPixels += 1
                    }
                }
                if warmInkPixels >= 8 {
                    firstWarmIllustrationY = y
                    break
                }
            }
        }

        return (firstActionY, firstWarmIllustrationY)
    }

    private func luminanceStats(of image: CGImage) throws -> (marginLuminance: Double, meanLuminance: Double, spanContrast: Double) {
        let width = image.width
        let height = image.height
        let space = try XCTUnwrap(CGColorSpace(name: CGColorSpace.sRGB))
        var pixels = [UInt8](repeating: 0, count: width * height * 4)
        let context = try XCTUnwrap(CGContext(
            data: &pixels,
            width: width,
            height: height,
            bitsPerComponent: 8,
            bytesPerRow: width * 4,
            space: space,
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        ))
        context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))

        func linear(_ channel: Double) -> Double {
            channel <= 0.04045 ? channel / 12.92 : pow((channel + 0.055) / 1.055, 2.4)
        }

        var marginSum = 0.0
        var marginCount = 0.0
        var totalSum = 0.0
        var sampleCount = 0.0
        var minLum = 1.0
        var maxLum = 0.0

        for y in stride(from: 0, to: height, by: 8) {
            for x in stride(from: 0, to: width, by: 8) {
                let offset = (y * width + x) * 4
                let r = Double(pixels[offset]) / 255.0
                let g = Double(pixels[offset + 1]) / 255.0
                let b = Double(pixels[offset + 2]) / 255.0
                let lum = 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)
                totalSum += lum
                sampleCount += 1
                minLum = min(minLum, lum)
                maxLum = max(maxLum, lum)
                if x < 60 || x >= width - 60 || y < 40 || y >= height - 40 {
                    marginSum += lum
                    marginCount += 1
                }
            }
        }

        return (
            marginLuminance: marginSum / max(1, marginCount),
            meanLuminance: totalSum / max(1, sampleCount),
            spanContrast: (maxLum + 0.05) / (minLum + 0.05)
        )
    }
}
