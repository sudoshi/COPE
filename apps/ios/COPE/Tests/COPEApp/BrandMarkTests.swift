import DesignSystem
import SwiftUI
import UIKit
import XCTest

final class BrandMarkTests: XCTestCase {
    func testAppAndWidgetBundleTheSameOfflineMark() throws {
        let mark = try XCTUnwrap(Bundle.main.url(forResource: "CopeMark", withExtension: "png"))
        let plugins = try XCTUnwrap(Bundle.main.builtInPlugInsURL)
        let widget = plugins.appending(path: "COPEMoment.appex/CopeMark.png")
        let image = try XCTUnwrap(UIImage(contentsOfFile: mark.path)?.cgImage)
        let widgetImage = try XCTUnwrap(UIImage(contentsOfFile: widget.path)?.cgImage)
        XCTAssertEqual(image.width, image.height)
        XCTAssertGreaterThanOrEqual(image.width, 96 * 3)
        XCTAssertEqual(try pixels(image), try pixels(widgetImage))
    }

    @MainActor
    func testSmallMarkKeepsOriginalColorsInBothAppearances() throws {
        let light = try render(.light)
        XCTAssertGreaterThan(coverage(light), 0.9)
        XCTAssertEqual(light, try render(.dark))
    }

    @MainActor
    func testMonochromeWidgetHasAVisibleLetterAndTransparentField() throws {
        // A missing resource is empty. A templated app icon fills nearly the whole square.
        let filled = coverage(try render(.dark, monochrome: true))
        XCTAssertGreaterThan(filled, 0.10)
        XCTAssertLessThan(filled, 0.30)
    }

    @MainActor
    private func render(_ scheme: ColorScheme, monochrome: Bool = false) throws -> Data {
        let view = CopeBrandMark(size: 34, monochrome: monochrome)
            .foregroundStyle(scheme == .dark ? Color.white : Color.black)
            .environment(\.colorScheme, scheme)
        let renderer = ImageRenderer(content: view)
        renderer.scale = 3
        let image = try XCTUnwrap(renderer.uiImage)
        XCTAssertEqual(image.size, CGSize(width: 34, height: 34))
        let attachment = XCTAttachment(image: image)
        attachment.name = monochrome ? "COPE-Glyph" : "COPE-Mark-\(scheme)"
        attachment.lifetime = .keepAlways
        add(attachment)
        return try pixels(XCTUnwrap(image.cgImage))
    }

    private func pixels(_ image: CGImage) throws -> Data {
        let width = image.width, height = image.height
        let context = try XCTUnwrap(CGContext(
            data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
            space: CGColorSpaceCreateDeviceRGB(),
            bitmapInfo: CGBitmapInfo.byteOrder32Big.rawValue | CGImageAlphaInfo.premultipliedLast.rawValue
        ))
        context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
        return Data(bytes: try XCTUnwrap(context.data), count: width * height * 4)
    }

    private func coverage(_ rgba: Data) -> Double {
        let opaque = stride(from: 3, to: rgba.count, by: 4).count { rgba[$0] > 127 }
        return Double(opaque) / Double(rgba.count / 4)
    }
}
