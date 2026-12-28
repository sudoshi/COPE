import DesignSystem
import FeatureToday
import SwiftUI

/// Only displayed inside unlocked Care. A response from an earlier session
/// never becomes a banner, a notification, or a locally persisted letter.
struct VisitFocus: Decodable, Sendable, Equatable, Identifiable {
    let id: UUID
    let text: String
    let clinician_display: String?
    let created_at: String

    struct Response: Decodable, Sendable {
        let takeaway: VisitFocus?
    }

    var date: Date? {
        (try? Date.ISO8601FormatStyle(includingFractionalSeconds: true).parse(created_at))
            ?? (try? Date.ISO8601FormatStyle().parse(created_at))
    }

    var author: String {
        let value = clinician_display?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return value.isEmpty ? "Your care team" : value
    }

    var presentable: Bool {
        date != nil && text.utf16.count <= 280 && !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }
}

struct VisitFocusView: View {
    private typealias Palette = DesignSystem.CopeColor
    let api: APIClient
    @Environment(\.scenePhase) private var phase
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.revealCareDetails) private var revealDetails
    @State private var focus: VisitFocus?
    @State private var opened = false
    @State private var retry = false
    @State private var loading = false

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if let focus, let date = focus.date {
                // Match the entire visible card to its accessible hit target.
                // On small screens the center can be below the heading.
                Button {
                    opened.toggle()
                } label: {
                    VStack(alignment: .leading, spacing: 14) {
                        HStack(spacing: 12) {
                            if !typeSize.isAccessibilitySize {
                                Image(systemName: "leaf")
                                    .font(.title2).accessibilityHidden(true)
                            }
                            VStack(alignment: .leading, spacing: 5) {
                                Text("Your visit takeaway")
                                    .font(CopeFont.sectionTitle)
                                    .foregroundStyle(Palette.ink)
                                Text(verbatim: focus.author + " · " + date.formatted(date: .abbreviated, time: .omitted))
                                    .font(CopeFont.callout)
                            }
                            .fixedSize(horizontal: false, vertical: true)
                            .layoutPriority(1)
                            Spacer(minLength: 0)
                            Image(systemName: opened ? "chevron.up" : "chevron.down")
                                .font(.callout).accessibilityHidden(true)
                        }
                        .foregroundStyle(Palette.brandInk)
                        .frame(minHeight: 44)
                        if opened {
                            Divider()
                            Text(verbatim: focus.text)
                                .font(CopeFont.body)
                                .foregroundStyle(Palette.ink)
                                .lineSpacing(3)
                                .fixedSize(horizontal: false, vertical: true)
                                .onAppear { revealDetails?() }
                        }
                    }
                    .multilineTextAlignment(.leading)
                    .padding(16)
                    .background(Palette.brandSoft, in: RoundedRectangle(cornerRadius: CopeRadius.card))
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("care.focus")
                .accessibilityValue(opened ? "Expanded" : "Collapsed")
                .accessibilityHint(opened ? "Hide your takeaway" : "Show your takeaway")
            } else if retry {
                Button { Task { await refresh() } } label: {
                    Label("Try loading visit notes again", systemImage: "arrow.clockwise")
                        .foregroundStyle(Palette.brandInk).font(CopeFont.callout)
                        .frame(minHeight: 44)
                }
                .disabled(loading)
            }
        }
        .privacySensitive()
        .task(id: phase) {
            if phase == .active { await refresh() }
            if phase == .background { opened = false }
        }
    }

    private func refresh() async {
        guard !loading else { return }
        loading = true
        defer { loading = false }
        do {
            let response = try await api.liveRequest(path: "/api/v1/pre-visit/current/takeaway",
                                                     as: VisitFocus.Response.self)
            guard !Task.isCancelled else { return }
            let newValue = response.takeaway
            if newValue?.id != focus?.id { opened = false }
            focus = newValue?.presentable == true ? newValue : nil
            retry = false
        } catch LiveRequestError.status(404) {
            // Earlier servers do not offer a takeaway.
            if !Task.isCancelled { focus = nil; retry = false }
        } catch {
            guard !Task.isCancelled else { return }
            focus = nil
            opened = false
            retry = true
        }
    }
}
