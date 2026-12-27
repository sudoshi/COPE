import Foundation
import SwiftUI
import ImageIO

/// Public decoration only. The gallery never reads a patient, a symptom or a location.
public struct Landscape: Identifiable, Equatable, Sendable {
    public let id: String
    public let title: String
    public let description: String
    public let credit: String
    public let license: String
    public let day: URL?
    public let night: URL?

    public init(id: String, title: String, description: String, credit: String, license: String, day: URL?, night: URL?) {
        self.id = id
        self.title = title
        self.description = description
        self.credit = credit
        self.license = license
        self.day = day
        self.night = night
    }

    private static func local(_ name: String, _ title: String, _ description: String) -> Landscape {
        func file(_ edition: String) -> URL? {
            Bundle.module.url(forResource: name + edition, withExtension: "jpg", subdirectory: "Lake")
        }
        return Landscape(id: "local." + (name.isEmpty ? "lake" : name.lowercased()), title: title,
                         description: description, credit: "COPE · AI-generated illustration",
                         license: "Created for COPE", day: file("Day"), night: file("Night"))
    }

    public static let lake = local("", "Still water", "A red canoe drifts across a misty mountain lake.")
    public static let coast = local("Coast", "Tidal pools", "A lighthouse looks out over a curve of beach and small tide pools.")
    public static let garden = local("Garden", "Rain garden", "Rain makes rings in a lily pond beneath a red footbridge.")
    public static let river = local("River", "River bend", "A river winds through wooded hills in autumn.")
    public static let pines = local("Pines", "Cedar grove", "A fox rests in a clearing between tall trunks and ferns.")
    public static let bundled: [Landscape] = [.lake, .coast, .garden, .river, .pines]

    /// Re-evaluate on return to the app, never on a timer behind a form.
    /// A fixed calendar anchor keeps the rotation continuous across DST and New Year.
    public static func selection(in collection: [Landscape], pinned: String?, at date: Date, zone: TimeZone) -> Landscape {
        guard !collection.isEmpty else { return .lake }
        if let pinned, let match = collection.first(where: { $0.id == pinned }) { return match }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        let anchor = calendar.date(from: DateComponents(year: 2026, month: 12, day: 27)) ?? .distantPast
        let day = calendar.dateComponents([.day], from: anchor, to: calendar.startOfDay(for: date)).day ?? 0
        let hour = calendar.component(.hour, from: date)
        let block = hour < 6 || hour >= 22 ? 2 : hour < 14 ? 0 : 1
        // A step coprime with the collection size visits every scene at a given time of day.
        let stride = collection.count.isMultiple(of: 3) ? (collection.count > 3 ? collection.count - 1 : 1) : 3
        let index = ((day - (hour < 6 ? 1 : 0)) * stride + block) % collection.count
        return collection[(index + collection.count) % collection.count]
    }

    public func file(dark: Bool) -> URL? {
        let url = dark ? night : day
        return url?.isFileURL == true ? url : nil
    }
}

public extension EnvironmentValues {
    @Entry var currentLandscape: Landscape = .lake
    @Entry var openLandscapeGallery: (@MainActor @Sendable () -> Void)? = nil
}

/// Decode off the main actor. Constrain the gallery's thumbnails even on a 3x screen.
private actor PrintCache {
    static let shared = PrintCache()
    private let cache = NSCache<NSString, CGImage>()

    init() { cache.totalCostLimit = 20 * 1_024 * 1_024 }

    func picture(at url: URL, size: Int) -> CGImage? {
        guard url.isFileURL else { return nil }
        let key = (url.path + "#" + String(size)) as NSString
        if let image = cache.object(forKey: key) { return image }
        guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
              let image = CGImageSourceCreateThumbnailAtIndex(source, 0, [
                kCGImageSourceCreateThumbnailFromImageAlways: true,
                kCGImageSourceCreateThumbnailWithTransform: true,
                kCGImageSourceThumbnailMaxPixelSize: size,
                kCGImageSourceShouldCacheImmediately: true
              ] as CFDictionary) else { return nil }
        cache.setObject(image, forKey: key, cost: image.bytesPerRow * image.height)
        return image
    }
}

public struct LandscapeArt: View {
    @Environment(\.colorScheme) private var scheme
    @Environment(\.currentLandscape) private var selected
    @State private var picture: CGImage?
    private let override: Landscape?
    private let thumbnail: Bool

    public init(_ landscape: Landscape? = nil, thumbnail: Bool = false) {
        override = landscape
        self.thumbnail = thumbnail
    }

    public var body: some View {
        let landscape = override ?? selected
        let dark = scheme == .dark
        let url = landscape.file(dark: dark)
        GeometryReader { frame in
            if let picture {
                Image(decorative: picture, scale: 1)
                    .resizable()
                    .scaledToFill()
                    .frame(width: frame.size.width, height: frame.size.height)
                    .clipped()
            }
        }
        .background(dark ? Color(red: 0.05, green: 0.16, blue: 0.19) : Color(red: 0.99, green: 0.9, blue: 0.78))
        .task(id: url) {
            let size = thumbnail ? 440 : 1_200
            var decoded: CGImage?
            if let url { decoded = await PrintCache.shared.picture(at: url, size: size) }
            if decoded == nil, let fallback = Landscape.lake.file(dark: dark) {
                decoded = await PrintCache.shared.picture(at: fallback, size: size)
            }
            if !Task.isCancelled { picture = decoded }
        }
        .accessibilityHidden(true)
        .allowsHitTesting(false)
    }
}
