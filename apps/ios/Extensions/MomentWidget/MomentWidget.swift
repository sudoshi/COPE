import AppIntents
import SwiftUI
import WidgetKit

private struct Moment: TimelineEntry {
    let date: Date
}

private struct Moments: TimelineProvider {
    func placeholder(in context: Context) -> Moment { Moment(date: .now) }
    func getSnapshot(in context: Context, completion: @escaping (Moment) -> Void) {
        completion(placeholder(in: context))
    }
    func getTimeline(in context: Context, completion: @escaping (Timeline<Moment>) -> Void) {
        completion(Timeline(entries: [placeholder(in: context)], policy: .never))
    }
}

private struct MomentView: View {
    @Environment(\.widgetFamily) private var family
    @Environment(\.widgetRenderingMode) private var renderingMode

    var body: some View {
        Group {
            switch family {
            case .accessoryCircular:
                ZStack { CopeBrandMark(size: 40, monochrome: true) }
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(QuickLogSurface.name)
            case .accessoryInline:
                Label {
                    Text(QuickLogSurface.name)
                } icon: {
                    CopeBrandMark(size: 16, monochrome: true)
                }
            case .accessoryRectangular:
                Label {
                    Text(QuickLogSurface.action).font(.headline)
                } icon: {
                    CopeBrandMark(size: 26, monochrome: true)
                }
            default:
                VStack(alignment: .leading, spacing: 6) {
                    HStack(spacing: 7) {
                        CopeBrandMark(size: 28, monochrome: renderingMode != .fullColor)
                        Text(QuickLogSurface.name).font(.caption.bold()).tracking(1.5)
                    }
                    Spacer(minLength: 0)
                    Button(intent: LogMood()) {
                        HStack {
                            Text(QuickLogSurface.action).font(.headline)
                            Spacer(minLength: 2)
                            Image(systemName: "arrow.up.right")
                        }
                        .frame(minHeight: 44).contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                }
                .foregroundStyle(.white)
            }
        }
        .widgetURL(QuickLogSurface.url)
        .containerBackground(for: .widget) {
            LinearGradient(colors: [Color(red: 0.157, green: 0.400, blue: 0.710),
                                    Color(red: 0.090, green: 0.267, blue: 0.525)],
                           startPoint: .topLeading, endPoint: .bottomTrailing)
        }
    }
}

@main
struct MomentWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "COPEMoment", provider: Moments()) { _ in MomentView() }
            .configurationDisplayName(QuickLogSurface.name)
            .description(QuickLogSurface.description)
            .supportedFamilies([.systemSmall, .accessoryCircular, .accessoryInline, .accessoryRectangular])
    }
}
