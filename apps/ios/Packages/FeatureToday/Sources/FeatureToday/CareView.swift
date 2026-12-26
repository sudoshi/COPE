import SwiftUI
import DesignSystem

/// Keep support accessible without implying an active care-team connection.
public struct CareView: View {
    public init() {}

    public var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Text("Care").font(CopeFont.sectionTitle).foregroundStyle(CopeColor.ink)
                CrisisResources()
                FeatureCard(tint: .teal) {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("TestFlight beta").copeSectionLabel(CopeColor.tealInk)
                        Text("Use fictional answers only. No one monitors your check-ins. Care team messaging and personal safety plans are unavailable in this beta.")
                            .foregroundStyle(CopeColor.ink)
                    }
                }
            }
            .padding(.horizontal, CopeSpacing.screenH)
            .padding(.vertical, 18)
        }
    }
}

#Preview { CareView() }
