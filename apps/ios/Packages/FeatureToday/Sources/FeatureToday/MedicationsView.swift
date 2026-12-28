#if DEBUG
import SwiftUI
import DesignSystem

/// Medications (build bible §6.9): today's doses grouped by time with adherence
/// toggles + a side-effect prompt. Demo data; logging posts via outbox next.
public struct MedicationsView: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    private let model: MedicationsModel
    @State private var taken: [String: Bool]

    public init(model: MedicationsModel = .sample) {
        self.model = model
        _taken = State(initialValue: Dictionary(uniqueKeysWithValues: model.allMeds.map { ($0.id, $0.taken) }))
    }

    private var doneCount: Int { taken.values.filter { $0 }.count }

    public var body: some View {
        VStack(spacing: 0) {
            header
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    summaryCard
                    ForEach(model.groups) { grp in
                        group(grp.time) {
                            ForEach(grp.meds) { med in medRow(med) }
                        }
                    }
                    sideEffectPrompt
                }
                .padding(.horizontal, CopeSpacing.screenH).padding(.bottom, 30)
            }
        }
        .copePhotoBackdrop(reduceMotion: reduceMotion)
    }

    private var header: some View {
        HStack(spacing: 12) {
            Button { dismiss() } label: {
                Image(systemName: "chevron.left").font(.system(size: 16, weight: .semibold)).foregroundStyle(CopeColor.ink)
                    .frame(width: 38, height: 38).background(CopeColor.surface).clipShape(Circle())
                    .overlay(Circle().strokeBorder(CopeColor.line, lineWidth: 1))
            }.buttonStyle(.plain)
            Text("Medications").font(CopeFont.sectionTitle).foregroundStyle(CopeColor.ink)
            Spacer()
            Image(systemName: "plus").font(.system(size: 16, weight: .semibold)).foregroundStyle(CopeColor.brand)
                .frame(width: 38, height: 38).background(CopeColor.surface).clipShape(Circle())
                .overlay(Circle().strokeBorder(CopeColor.line, lineWidth: 1))
        }
        .padding(.horizontal, CopeSpacing.screenH).padding(.top, 6).padding(.bottom, 12)
    }

    private var summaryCard: some View {
        HStack(spacing: 12) {
            Text("\(doneCount)/\(model.total)").font(CopeFont.fraunces(30)).foregroundStyle(CopeColor.brand)
            VStack(alignment: .leading, spacing: 2) {
                Text("Today's doses").font(CopeFont.bodyStrong).foregroundStyle(CopeColor.ink)
                Text(model.summaryNote)
                    .font(CopeFont.caption).foregroundStyle(CopeColor.ink2).fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 0)
        }
        .copeCard(padding: 16)
    }

    private func group<Content: View>(_ title: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(title).copeSectionLabel(CopeColor.ink3).padding(.leading, 4)
            content()
        }
    }

    private func medRow(_ med: Medication) -> some View {
        let isDaytime = !med.isEvening
        return HStack(spacing: 14) {
            Image(systemName: "pills.fill")
                .font(.system(size: 18)).foregroundStyle(isDaytime ? CopeColor.brandInk : CopeColor.clay)
                .frame(width: 44, height: 44).background(isDaytime ? CopeColor.brandSoft : CopeColor.claySoft)
                .clipShape(RoundedRectangle(cornerRadius: CopeRadius.iconTile, style: .continuous))
            VStack(alignment: .leading, spacing: 2) {
                Text(med.name).font(CopeFont.bodyStrong).foregroundStyle(CopeColor.ink)
                Text(med.dose).font(CopeFont.caption).foregroundStyle(CopeColor.ink2)
            }
            Spacer(minLength: 8)
            MedToggle(isOn: Binding(get: { taken[med.id] ?? false }, set: { taken[med.id] = $0 }))
        }
        .copeCard(padding: 15)
    }

    private var sideEffectPrompt: some View {
        HStack(spacing: 10) {
            Image(systemName: "info.circle").font(.system(size: 16)).foregroundStyle(CopeColor.ink3)
            (Text("Noticing a side effect? ").foregroundColor(CopeColor.ink2)
             + Text("Log it for your team →").foregroundColor(CopeColor.brand).bold())
                .font(CopeFont.caption).fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 16).padding(.vertical, 14)
        .background(CopeColor.surface2)
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(CopeColor.line, style: StrokeStyle(lineWidth: 1, dash: [5])))
        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
    }
}

#Preview { MedicationsView() }
#endif
