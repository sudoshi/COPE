import DesignSystem
import FeatureToday
import SwiftUI

/// A device preference shared by Welcome and Today. Never use the active
/// account, mood, sleep, clinical time zone or check-in cadence to choose art.
@MainActor
@Observable
final class LandscapeLibrary {
    private let defaults: UserDefaults
    private let feed: LandscapeFeed
    private let origin: URL
    private static let pinKey = "cope.illustration.pinned"
    private static let updateKey = "cope.illustration.updates"
    private var request = UUID()
    private var lastAttempt: Date?
    private(set) var collection = Landscape.bundled
    private(set) var selection = Landscape.lake
    private(set) var pinned: String?
    private(set) var downloads: Bool
    private(set) var loading = false
    private(set) var removing = false
    private(set) var issue: String?

    init(defaults: UserDefaults = .standard, feed: LandscapeFeed = .shared,
         origin: URL = AppConfiguration.current.apiBaseURL) {
        self.defaults = defaults
        self.feed = feed
        self.origin = origin
        pinned = defaults.string(forKey: Self.pinKey)
        // A missing preference enables the public collection. A person's
        // explicit choice always wins, even before sign-in and after logout.
        downloads = (defaults.object(forKey: Self.updateKey) as? Bool) ?? true
        choose()
    }

    func choose(_ scene: Landscape? = nil, automatic: Bool = false, at date: Date = .now, zone: TimeZone = .current) {
        if automatic || scene != nil {
            pinned = scene?.id
            defaults.set(pinned, forKey: Self.pinKey)
        }
        selection = Landscape.selection(in: collection, pinned: pinned, at: date, zone: zone)
    }

    func onReturn() async {
        choose()
        guard downloads, !removing, !loading else { return }
        if let lastAttempt, (0..<3_600).contains(Date().timeIntervalSince(lastAttempt)) { return }
        let token = request
        let cache = await feed.cached()
        guard token == request, downloads else { return }
        if !cache.isEmpty {
            update(cache)
            choose()
        }
        await refresh()
    }

    func setDownloads(_ enabled: Bool) async {
        guard !removing else { return }
        downloads = enabled
        defaults.set(enabled, forKey: Self.updateKey)
        request = UUID()
        issue = nil
        lastAttempt = nil
        if enabled {
            await refresh()
        } else {
            loading = false
            update([])
            choose()
            removing = true
            defer { removing = false }
            do { try await feed.clear() }
            catch { issue = "Updates are off. COPE couldn’t remove the saved pictures. Try again." }
        }
    }

    func refresh() async {
        guard downloads, !removing, !loading else { return }
        let token = request
        lastAttempt = Date()
        loading = true
        issue = nil
        defer { if token == request { loading = false } }
        do {
            guard origin.host != "configuration.invalid" else { throw LandscapeFeed.Failure.invalidOrigin }
            let result = try await feed.refresh(baseURL: origin)
            guard token == request, downloads else { return }
            update(result)
            // A refresh must not move the scenery behind a reader or an open form.
            if let pinned, pinned != selection.id || !collection.contains(selection) { choose() }
        } catch {
            if token == request, !Task.isCancelled {
                issue = "Couldn’t get new pictures. Your offline collection is still here."
            }
        }
    }

    private func update(_ scenes: [DownloadedLandscape]) {
        collection = Landscape.bundled + scenes.map {
            Landscape(id: "feed." + $0.id, title: $0.title, description: $0.description,
                      credit: $0.credit, license: $0.license, day: $0.day, night: $0.night)
        }
        if let pinned, !collection.contains(where: { $0.id == pinned }) {
            self.pinned = nil
            defaults.removeObject(forKey: Self.pinKey)
        }
        if !collection.contains(selection) { choose() }
    }
}

struct LandscapeGallery: View {
    private typealias Colors = DesignSystem.CopeColor
    let library: LandscapeLibrary
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var type
    @State private var support = false

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Button { dismiss() } label: {
                    Image(systemName: "xmark").font(.system(size: 17, weight: .semibold))
                        .frame(width: 44, height: 44)
                        .background(Colors.surface, in: Circle())
                }
                .accessibilityLabel("Close landscapes")
                .accessibilityIdentifier("landscapes.close")
                Spacer(minLength: 8)
                CrisisButton { support = true }
            }
            .padding(.horizontal, CopeSpacing.screenH)
            .padding(.vertical, 10)
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    Text("Landscapes")
                        .font(CopeFont.display)
                        .accessibilityAddTraits(.isHeader)
                    Text("Keep a favorite or let the view change with the time of day.")
                        .foregroundStyle(Colors.ink2)
                    Button { library.choose(automatic: true) } label: {
                        HStack(alignment: .firstTextBaseline, spacing: 12) {
                            if !type.isAccessibilitySize {
                                Image(systemName: "shuffle").accessibilityHidden(true)
                            }
                            Text("Change through the day")
                                .multilineTextAlignment(.leading)
                                .fixedSize(horizontal: false, vertical: true)
                                .frame(maxWidth: .infinity, alignment: .leading)
                            if library.pinned == nil {
                                Image(systemName: "checkmark.circle.fill")
                                    .font(.system(size: type.isAccessibilitySize ? 24 : 18))
                                    .accessibilityHidden(true)
                            }
                        }
                        .font(CopeFont.bodyStrong)
                        .foregroundStyle(Colors.tealInk)
                        .padding(15)
                        .background(Colors.tealSoft, in: RoundedRectangle(cornerRadius: 18))
                    }
                    .accessibilityAddTraits(library.pinned == nil ? .isSelected : [])
                    .accessibilityIdentifier("landscapes.automatic")
                    updates
                    LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 12),
                                             count: type >= .xxLarge ? 1 : 2), spacing: 18) {
                        ForEach(library.collection) { scene in
                            tile(scene)
                        }
                    }
                    if let current = library.collection.first(where: { $0.id == library.selection.id }) {
                        Text("On display · " + current.title)
                            .font(CopeFont.bodyStrong)
                            .accessibilityIdentifier("landscapes.current")
                        Text([current.description, current.credit, current.license].joined(separator: "\n"))
                            .font(CopeFont.callout)
                            .foregroundStyle(Colors.ink2)
                    }
                }
                .frame(maxWidth: 530)
                .padding(.horizontal, CopeSpacing.screenH)
                .padding(.bottom, 30)
            }
        }
        .buttonStyle(.plain)
        .font(CopeFont.body)
        .foregroundStyle(Colors.ink)
        .background(Colors.canvas.ignoresSafeArea())
        .fullScreenCover(isPresented: $support) { SafetyPlanView() }
    }

    private func tile(_ landscape: Landscape) -> some View {
        let pinned = library.pinned == landscape.id
        return Button {
            library.choose(landscape)
        } label: {
            VStack(alignment: .leading, spacing: 7) {
                LandscapeArt(landscape, thumbnail: true)
                    .aspectRatio(1.5, contentMode: .fit)
                    .clipShape(RoundedRectangle(cornerRadius: 16))
                    .overlay(alignment: .bottomTrailing) {
                        if pinned {
                            Image(systemName: "pin.fill")
                                .font(.body)
                                .padding(8)
                                .background(Colors.surface, in: Circle())
                                .padding(6)
                        }
                    }
                Text(landscape.title)
                    .font(CopeFont.bodyStrong)
                    .multilineTextAlignment(.leading)
                    .foregroundStyle(pinned ? Colors.tealInk : Colors.ink)
            }
            .contentShape(Rectangle())
        }
        .accessibilityIdentifier("landscapes." + landscape.id)
        .accessibilityLabel(landscape.title)
        .accessibilityValue(landscape.description)
        .accessibilityHint("Keeps this landscape until you choose another.")
        .accessibilityAddTraits(pinned ? .isSelected : [])
    }

    private var updates: some View {
        VStack(alignment: .leading, spacing: 10) {
            Toggle(type.isAccessibilitySize ? "Get new art" : "Download new landscapes", isOn: Binding(
                get: { library.downloads },
                set: { enabled in Task { await library.setDownloads(enabled) } }
            ))
            .font(CopeFont.bodyStrong)
            .tint(Colors.tealInk)
            .disabled(library.removing)
            .accessibilityHint("Turning this off removes downloaded landscapes from this iPhone.")
            .accessibilityIdentifier("landscapes.updates")
            Text(library.downloads
                 ? "COPE checks for art daily on unmetered Wi-Fi, even before sign-in. It sends no account or health details. Turn off to remove downloads."
                 : "Only the five built-in scenes are used. Turn this on to check for new art daily on unmetered Wi-Fi.")
                .font(CopeFont.callout)
                .foregroundStyle(Colors.ink2)
            if library.loading {
                ProgressView("Looking for new pictures…")
            } else if let issue = library.issue {
                Text(issue).font(CopeFont.callout)
                Button("Try again") {
                    Task {
                        if library.downloads { await library.refresh() }
                        else { await library.setDownloads(false) }
                    }
                }
                .frame(minHeight: 44)
                .foregroundStyle(Colors.tealInk)
                .accessibilityIdentifier("landscapes.retry")
            } else if library.downloads {
                Label("\(library.collection.count) landscapes on this iPhone", systemImage: "checkmark.circle")
                    .font(CopeFont.callout)
                    .foregroundStyle(Colors.tealInk)
                    .accessibilityIdentifier("landscapes.ready")
            }
        }
        .padding(16)
        .background(Colors.surface, in: RoundedRectangle(cornerRadius: 18))
    }
}
