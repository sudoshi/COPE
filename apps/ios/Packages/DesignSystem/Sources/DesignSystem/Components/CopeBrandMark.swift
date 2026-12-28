import ImageIO
import SwiftUI

/// Shared with the widget without linking the app's other UI or services.
/// Xcode packages the Home Screen artwork into each target's main bundle.
public struct CopeBrandMark: View {
    private let size: CGFloat
    private let monochrome: Bool

    public init(size: CGFloat, monochrome: Bool = false) {
        self.size = size
        self.monochrome = monochrome
    }

    public var body: some View {
        Group {
            if monochrome, let glyph = Self.glyph {
                Image(decorative: glyph, scale: 1)
                    .renderingMode(.template)
                    .resizable()
                    .interpolation(.high)
                    .scaleEffect(1.3)
            } else if let artwork = Self.artwork {
                let shape = RoundedRectangle(cornerRadius: size * 0.225, style: .continuous)
                Image(decorative: artwork, scale: 1)
                    .renderingMode(.original)
                    .resizable()
                    .interpolation(.high)
                    .clipShape(shape)
                    .overlay(shape.strokeBorder(.white.opacity(0.22), lineWidth: 0.5))
            }
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }

    // The build phase writes a loose PNG, not an asset catalog entry.
    private static let artwork: CGImage? = {
        guard let url = Bundle.main.url(forResource: "CopeMark", withExtension: "png"),
              let source = CGImageSourceCreateWithURL(url as CFURL, nil) else { return nil }
        return CGImageSourceCreateImageAtIndex(source, 0, nil)
    }()

    // A template made from the opaque square would appear as a solid block.
    // The blue field has a low red channel. Mask it once at source resolution
    // to retain the actual white letter, including its fine serif, for WidgetKit.
    private static let glyph: CGImage? = {
        guard let image = artwork,
              image.colorSpace?.model == .rgb, image.bitsPerComponent == 8 else { return nil }
        return image.copy(maskingColorComponents: [0, 118, 0, 255, 0, 255])
    }()
}
