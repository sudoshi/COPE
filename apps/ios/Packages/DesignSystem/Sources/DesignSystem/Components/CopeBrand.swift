import SwiftUI

/// Keep one spoken name even when only the mark fits beside a support action.
public struct CopeWordmark: View {
    public init() {}

    public var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 9) {
                CopeBrandMark(size: 34)
                Text("COPE")
                    .font(CopeFont.fraunces(22, .semibold, relativeTo: .headline))
                    .tracking(1.2)
                    .foregroundStyle(CopeColor.ink)
            }
            .fixedSize()
            CopeBrandMark(size: 34)
        }
        .dynamicTypeSize(...DynamicTypeSize.xxLarge)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("COPE")
        .accessibilityAddTraits(.isStaticText)
        .accessibilityIdentifier("cope.wordmark")
    }
}

/// A profile initial takes the place of the mark. At accessibility sizes
/// give all of the available width to the heading.
public struct CopePageHeading: View {
    private let section: String?
    private let title: String
    private let initial: String?
    @Environment(\.dynamicTypeSize) private var typeSize

    public init(section: String? = nil, title: String, initial: String? = nil) {
        self.section = section
        self.title = title
        self.initial = initial
    }

    public var body: some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 4) {
                if let section { Text(section).copeSectionLabel(CopeColor.brandInk) }
                Text(verbatim: title)
                    .font(CopeFont.display)
                    .foregroundStyle(CopeColor.ink)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)
            }
            if !typeSize.isAccessibilitySize {
                Spacer(minLength: 0)
                if let initial {
                    Text(verbatim: initial)
                        .font(CopeFont.fraunces(24, relativeTo: .title2))
                        .foregroundStyle(CopeColor.ink)
                        .frame(minWidth: 54, minHeight: 54)
                        .background(CopeColor.claySoft, in: Circle())
                        .accessibilityHidden(true)
                } else {
                    CopeBrandMark(size: section == nil ? 40 : 48)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}
