import SwiftUI
import DesignSystem

/// Public support also works without an authenticated session.
public struct CareView: View {
    private let messages: (() -> AnyView)?
    @Environment(\.personalSafetyPlan) private var personalPlan
    @State private var showPlan = false

    public init(messages: (() -> AnyView)? = nil) { self.messages = messages }

    public var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Text("Care").font(CopeFont.sectionTitle).foregroundStyle(CopeColor.ink)
                CrisisResources()
                if personalPlan != nil {
                    Button("My safety plan") { showPlan = true }
                        .buttonStyle(.copeSecondary)
                        .accessibilityIdentifier("care.plan")
                }
                if let messages { messages() }
            }
            .padding(.horizontal, CopeSpacing.screenH)
            .padding(.vertical, 18)
        }
        .copeFullCover(isPresented: $showPlan) { SafetyPlanView() }
    }
}
