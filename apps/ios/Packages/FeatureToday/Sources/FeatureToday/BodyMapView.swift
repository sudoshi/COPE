import SwiftUI
import DesignSystem

/// The same contours draw the figure and route taps. The text choices in the
/// check-in provide a second, nonvisual way to select every region.
struct BodyMapView: View {
    @Binding var selected: Set<String>
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        Canvas { context, size in
            BodyFigure.draw(in: &context, size: size, selection: selected, dark: scheme == .dark)
        }
        .frame(width: BodyFigure.size.width, height: BodyFigure.size.height)
        .contentShape(Rectangle())
        .onTapGesture { location in
            guard let region = BodyFigure.region(at: location) else { return }
            selected.formSymmetricDifference([region])
        }
        .accessibilityHidden(true)
        #if os(iOS)
        .sensoryFeedback(.selection, trigger: selected)
        #endif
    }
}

/// Frontal, relaxed standing pose. The crown is at y=12, chin at 112,
/// waist and elbows near 278, hips and wrists near 380, knees near 575.
/// Coordinates are relative to the centerline of a 500 × 800 artboard.
enum BodyFigure {
    static let size = CGSize(width: 220, height: 352)
    private static let mirror = CGAffineTransform(scaleX: -1, y: 1)

    private static func paired(_ path: Path) -> Path {
        path.union(path.applying(mirror))
    }

    private static let face = Path { p in
        p.start(0, 15)
        p.curve(28, 15, 38, 32, 35, 62)
        p.curve(44, 55, 44, 72, 38, 80)
        p.quad(36, 83, 33, 81)
        p.curve(31, 93, 26, 98, 15, 106)
        p.curve(5, 115, -5, 115, -15, 106)
        p.curve(-26, 98, -31, 93, -33, 81)
        p.quad(-36, 83, -38, 80)
        p.curve(-44, 72, -44, 55, -35, 62)
        p.curve(-38, 32, -28, 15, 0, 15)
        p.closeSubpath()
    }
    private static let hair = Path { p in
        p.start(-34, 69)
        p.curve(-39, 58, -44, 29, -29, 25)
        p.curve(-25, 11, -10, 9, -2, 13)
        p.curve(8, 6, 27, 14, 29, 22)
        p.curve(43, 27, 40, 55, 34, 69)
        p.curve(32, 57, 32, 44, 24, 39)
        p.curve(16, 46, 3, 44, -4, 39)
        p.quad(-14, 46, -26, 42)
        p.curve(-32, 47, -31, 58, -34, 69)
        p.closeSubpath()
    }
    private static let neck = Path { p in
        p.start(-20, 88)
        p.line(20, 88)
        p.curve(18, 118, 22, 119, 34, 127)
        p.curve(31, 162, -31, 162, -34, 127)
        p.curve(-22, 119, -18, 118, -20, 88)
        p.closeSubpath()
    }

    private static let shirt = Path { p in
        p.start(-34, 126)
        p.curve(-29, 151, 29, 151, 34, 126)
        p.curve(48, 134, 67, 136, 80, 142)
        p.curve(65, 158, 70, 185, 74, 208)
        p.curve(71, 234, 65, 253, 65, 278)
        p.curve(65, 289, 71, 301, 70, 309)
        p.curve(74, 317, 76, 333, 76, 343)
        p.curve(36, 352, -36, 352, -76, 343)
        p.curve(-76, 333, -74, 317, -70, 309)
        p.curve(-71, 301, -65, 289, -65, 278)
        p.curve(-65, 253, -71, 234, -74, 208)
        p.curve(-70, 185, -65, 158, -80, 142)
        p.curve(-67, 136, -48, 134, -34, 126)
        p.closeSubpath()
    }
    private static let sleeve = Path { p in
        p.start(79, 141)
        p.curve(102, 148, 103, 167, 113, 200)
        p.quad(93, 211, 73, 213)
        p.curve(69, 186, 61, 162, 79, 141)
        p.closeSubpath()
    }
    private static let arm = Path { p in
        p.start(76, 197)
        p.line(107, 188)
        // Upper arm, elbow, forearm and the outside of the wrist.
        p.curve(114, 214, 117, 235, 121, 258)
        p.curve(122, 268, 126, 273, 128, 279)
        p.curve(145, 301, 144, 334, 161, 374)
        p.curve(164, 382, 168, 383, 175, 387)
        // Thumb, index, middle, ring and little finger, palm facing forward.
        p.curve(181, 391, 183, 401, 194, 410)
        p.curve(199, 416, 191, 418, 186, 414)
        p.line(177, 405)
        p.curve(173, 403, 175, 412, 178, 418)
        p.line(189, 438)
        p.curve(193, 446, 186, 448, 182, 442)
        p.line(170, 422)
        p.line(182, 450)
        p.curve(184, 457, 177, 459, 174, 452)
        p.line(161, 425)
        p.line(170, 450)
        p.curve(173, 457, 166, 458, 163, 452)
        p.line(153, 427)
        p.line(158, 443)
        p.curve(160, 450, 154, 451, 151, 445)
        p.quad(143, 429, 141, 411)
        p.curve(138, 395, 145, 386, 139, 379)
        // Return along the softer inner edge of the forearm and biceps.
        p.curve(124, 350, 109, 329, 103, 302)
        p.curve(100, 290, 100, 284, 97, 277)
        p.curve(86, 251, 78, 228, 76, 197)
        p.closeSubpath()
    }

    private static let shorts = Path { p in
        p.start(-74, 333)
        p.line(74, 333)
        p.curve(82, 365, 86, 402, 82, 460)
        p.quad(45, 469, 6, 464)
        p.line(2, 408)
        p.quad(0, 404, -2, 408)
        p.line(-6, 464)
        p.quad(-45, 469, -82, 460)
        p.curve(-86, 402, -82, 365, -74, 333)
        p.closeSubpath()
    }
    private static let leg = Path { p in
        p.start(9, 451)
        p.line(79, 450)
        p.curve(78, 488, 69, 523, 69, 543)
        p.curve(71, 556, 71, 567, 68, 577)
        p.curve(67, 592, 75, 606, 74, 629)
        p.curve(73, 657, 65, 686, 67, 724)
        p.curve(67, 733, 71, 735, 68, 745)
        // Ankle and the top plane of a slightly turned-out foot.
        p.curve(68, 754, 83, 761, 87, 769)
        p.curve(91, 776, 88, 779, 82, 779)
        p.curve(81, 783, 78, 784, 73, 783)
        p.quad(71, 787, 63, 785)
        p.curve(61, 789, 53, 790, 50, 785)
        p.curve(44, 790, 34, 789, 36, 779)
        p.curve(38, 765, 33, 756, 36, 747)
        p.curve(32, 738, 38, 735, 37, 726)
        // Inner tibia, full calf, kneecap and thigh.
        p.curve(36, 689, 23, 667, 22, 641)
        p.curve(20, 613, 28, 601, 25, 588)
        p.curve(21, 575, 22, 566, 21, 555)
        p.curve(17, 529, 7, 489, 9, 451)
        p.closeSubpath()
    }

    private static let head = face.union(neck).union(hair).subtracting(shirt)
    private static let arms = paired(arm.union(sleeve))
    private static let legs = paired(leg).union(shorts).subtracting(shirt)
    private static let silhouette = head.union(arms).union(shirt).union(legs)
    private static let chest = shirt.intersection(Path(CGRect(x: -100, y: 118, width: 200, height: 117)))
    private static let zones: [(name: String, path: Path, marker: CGPoint)] = [
        ("head", head, CGPoint(x: 53, y: 65)),
        ("chest", chest, CGPoint(x: -43, y: 191)),
        ("stomach", shirt.subtracting(chest), CGPoint(x: -43, y: 284)),
        ("arms", arms, CGPoint(x: -130, y: 301)),
        ("legs", legs, CGPoint(x: 47, y: 505))
    ]

    static func region(at location: CGPoint, in size: CGSize = size) -> String? {
        guard CGRect(origin: .zero, size: size).contains(location) else { return nil }
        let point = CGPoint(x: location.x * 500 / size.width - 250, y: location.y * 800 / size.height)
        if let zone = zones.first(where: { $0.path.contains(point) }) { return zone.name }
        // Expand thin wrists, ankles and fingers without stealing direct hits.
        // Probe outward from a near miss. Expanding the entire contour via
        // strokedPath is expensive for the fine, closely spaced finger curves.
        let radius = 22 * 800 / size.height
        let nearby = zones.filter { $0.path.boundingRect.insetBy(dx: -radius, dy: -radius).contains(point) }
        guard !nearby.isEmpty else { return nil }
        for ring in 1...11 {
            let reach = radius * CGFloat(ring) / 11
            for zone in nearby {
                for direction in directions {
                    let sample = CGPoint(x: point.x + direction.dx * reach, y: point.y + direction.dy * reach)
                    if zone.path.contains(sample) { return zone.name }
                }
            }
        }
        return nil
    }

    private static let directions = (0..<8).map { index in
        let angle = CGFloat(index) * .pi / 4
        return CGVector(dx: cos(angle), dy: sin(angle))
    }

    // MARK: Illustration

    private static let umber = Color(hex: 0x714A3B)
    private static let edge = Color(hex: 0x1C4168)
    private static let hairInk = Color(hex: 0x303734)
    private static let skin = [Color(hex: 0xB87959), Color(hex: 0xE3A980), Color(hex: 0xDB9872), Color(hex: 0xBD7958)]
    private static let shirtBlue = [Color(hex: 0x83A8CF), Color(hex: 0xC1D9F4), Color(hex: 0xADCCED), Color(hex: 0x83A8CF)]

    static func draw(in context: inout GraphicsContext, size: CGSize, selection: Set<String>, dark: Bool) {
        context.translateBy(x: size.width / 2, y: 0)
        context.scaleBy(x: size.width / 500, y: size.height / 800)
        context.fill(Path(ellipseIn: CGRect(x: -109, y: 769, width: 218, height: 26)),
                     with: .color(.black.opacity(dark ? 0.2 : 0.065)))

        for side in [-1.0, 1.0] {
            var limb = context
            limb.scaleBy(x: side, y: 1)
            drawLeg(in: limb)
            drawArm(in: limb)
        }
        drawClothes(in: context)
        drawHead(in: context)
        if dark {
            context.rule(silhouette, color: .white.opacity(0.42), width: 1.8)
        }

        for zone in zones where selection.contains(zone.name) {
            // Keep the face and limbs warm, even with every region selected.
            // The outline and checkmark convey selection independently of tint.
            let shirtArea = zone.name == "chest" || zone.name == "stomach"
            let tint = shirtArea ? Color(hex: 0x215EA9).opacity(0.52) : Color(hex: 0xE8C792).opacity(0.20)
            context.fill(zone.path, with: .color(tint))
            let outline = dark ? Color(hex: 0xB0D5FF) : Color(hex: 0x103E81)
            if dark { context.rule(zone.path, color: Color(hex: 0x102E52), width: 7) }
            context.rule(zone.path, color: outline, width: 4.5)
            var badge = context
            badge.translateBy(x: zone.marker.x, y: zone.marker.y)
            let circle = Path(ellipseIn: CGRect(x: -19, y: -19, width: 38, height: 38))
            badge.fill(circle, with: .color(Color(hex: 0x174486)))
            badge.rule(circle, color: .white, width: 3)
            badge.rule(Path { p in p.start(-8, -1); p.line(-2, 5); p.line(9, -6) }, color: .white, width: 4)
        }
    }

    private static func drawLeg(in context: GraphicsContext) {
        context.shade(leg, colors: skin, start: CGPoint(x: 16, y: 540), end: CGPoint(x: 76, y: 540))
        context.rule(leg, color: umber.opacity(0.68))
        let shadow = umber.opacity(0.18)
        context.fill(Path { p in
            p.start(10, 462)
            p.line(78, 458)
            p.line(76, 470)
            p.quad(39, 471, 11, 482)
        }, with: .color(shadow))
        context.fill(Path { p in
            p.start(23, 539)
            p.curve(31, 556, 31, 573, 45, 577)
            p.curve(57, 578, 60, 571, 64, 562)
            p.curve(63, 580, 47, 588, 36, 581)
            p.quad(25, 577, 23, 539)
        }, with: .color(shadow))
        context.fill(Path { p in
            p.start(39, 776)
            p.quad(47, 756, 42, 749)
            p.quad(63, 773, 81, 772)
            p.quad(57, 768, 39, 776)
        }, with: .color(.white.opacity(0.14)))
        context.fill(Path { p in
            p.start(46, 597)
            p.curve(44, 618, 55, 670, 52, 717)
            p.quad(31, 622, 46, 597)
        }, with: .color(.white.opacity(0.15)))
        context.rule(Path { p in
            p.start(34, 553); p.quad(43, 548, 55, 551)
            p.start(42, 576); p.quad(49, 580, 55, 576)
            p.start(40, 743); p.quad(47, 749, 53, 745)
            p.start(63, 740); p.quad(62, 746, 65, 747)
            p.start(50, 785); p.quad(52, 777, 48, 775)
            p.start(63, 785); p.quad(65, 779, 61, 776)
            p.start(73, 783); p.quad(73, 777, 70, 775)
            p.start(82, 779); p.quad(82, 774, 78, 772)
        }, color: umber.opacity(0.55), width: 1.6)
    }

    private static func drawArm(in context: GraphicsContext) {
        context.shade(arm, colors: skin, start: CGPoint(x: 96, y: 298), end: CGPoint(x: 140, y: 282))
        context.rule(arm, color: umber.opacity(0.7))
        context.fill(Path { p in
            p.start(78, 208)
            p.line(109, 198)
            p.line(112, 209)
            p.quad(85, 220, 84, 243)
            p.quad(81, 227, 78, 208)
        }, with: .color(umber.opacity(0.22)))
        context.fill(Path { p in
            p.start(100, 277)
            p.quad(121, 293, 134, 338)
            p.quad(114, 307, 100, 277)
        }, with: .color(.white.opacity(0.18)))
        context.rule(Path { p in
            p.start(101, 274); p.quad(109, 272, 116, 277)
            p.start(117, 285); p.line(124, 278)
            p.start(142, 381); p.quad(151, 381, 159, 375)
            p.start(161, 390); p.quad(151, 398, 164, 412)
            p.start(145, 414); p.quad(152, 409, 156, 409)
        }, color: umber.opacity(0.52), width: 1.6)
    }

    private static func drawClothes(in context: GraphicsContext) {
        context.shade(shorts, colors: [Color(hex: 0x304F79), Color(hex: 0x4C73A1), Color(hex: 0x273F67)],
                      start: CGPoint(x: -80, y: 320), end: CGPoint(x: 70, y: 460))
        context.rule(shorts, color: edge)
        context.shade(neck, colors: skin, start: CGPoint(x: -30, y: 100), end: CGPoint(x: 32, y: 100))
        context.rule(neck, color: umber)
        context.fill(Path { p in
            p.start(-21, 95); p.line(20, 93); p.line(20, 110)
            p.quad(7, 130, -21, 115)
        }, with: .color(umber.opacity(0.3)))

        context.shade(shirt, colors: shirtBlue, start: CGPoint(x: -70, y: 190), end: CGPoint(x: 72, y: 219))
        context.rule(shirt, color: edge.opacity(0.75))
        for side in [-1.0, 1.0] {
            var half = context
            half.scaleBy(x: side, y: 1)
            half.shade(sleeve, colors: shirtBlue, start: CGPoint(x: 70, y: 189), end: CGPoint(x: 107, y: 177))
            half.rule(sleeve, color: edge.opacity(0.72))
            half.rule(Path { p in
                p.start(74, 205); p.quad(93, 202, 109, 194)
                p.start(0, 152); p.quad(34, 151, 41, 131)
                p.start(0, 342); p.quad(48, 342, 75, 335)
                p.start(7, 455); p.quad(42, 460, 82, 451)
                p.start(76, 350); p.quad(71, 373, 57, 380)
            }, color: edge.opacity(0.46))
            half.fill(Path { p in
                p.start(73, 208)
                p.curve(62, 199, 62, 188, 59, 180)
                p.quad(61, 215, 39, 225)
                p.quad(59, 223, 64, 218)
                p.line(53, 285)
                p.quad(61, 318, 68, 310)
                p.quad(59, 290, 73, 208)
            }, with: .color(edge.opacity(0.11)))
            half.fill(Path { p in
                p.start(76, 359)
                p.quad(76, 408, 65, 451)
                p.line(77, 449)
                p.quad(82, 394, 76, 359)
            }, with: .color(edge.opacity(0.24)))
        }
        context.rule(Path { p in
            p.start(-59, 306); p.quad(-39, 325, -15, 324)
            p.start(24, 306); p.quad(49, 307, 67, 298)
            p.start(-66, 312); p.line(-49, 322)
        }, color: edge.opacity(0.22), width: 2.5)
    }

    private static func drawHead(in context: GraphicsContext) {
        context.shade(face, colors: skin, start: CGPoint(x: -37, y: 60), end: CGPoint(x: 37, y: 60))
        context.rule(face, color: umber.opacity(0.8))
        for side in [-1.0, 1.0] {
            var half = context
            half.scaleBy(x: side, y: 1)
            half.rule(Path { p in
                p.start(8, 58); p.quad(16, 53, 24, 58)
            }, color: hairInk.opacity(0.88), width: 3.5)
            half.rule(Path { p in
                p.start(9, 66); p.quad(16, 70, 22, 65)
            }, color: hairInk, width: 2.7)
            half.rule(Path { p in
                p.start(36, 68); p.quad(42, 63, 36, 75)
            }, color: umber.opacity(0.62))
            half.fill(Path(ellipseIn: CGRect(x: 13, y: 74, width: 15, height: 8)), with: .color(Color(hex: 0xBF634A).opacity(0.22)))
        }
        context.rule(Path { p in
            p.start(0, 70); p.line(-3, 80); p.quad(1, 83, 4, 81)
            p.start(-8, 91); p.quad(0, 96, 9, 90)
        }, color: umber, width: 2.2)
        context.shade(hair, colors: [Color(hex: 0x4F5852), hairInk, Color(hex: 0x1F2A29)],
                      start: CGPoint(x: -21, y: 12), end: CGPoint(x: 15, y: 58))
        context.rule(hair, color: hairInk)
        context.rule(Path { p in
            p.start(-29, 34); p.quad(-20, 34, -10, 24)
            p.start(-8, 31); p.quad(3, 19, 14, 23)
            p.start(2, 34); p.quad(16, 37, 25, 30)
        }, color: .white.opacity(0.14), width: 3.5)
    }
}

private extension Path {
    mutating func start(_ x: CGFloat, _ y: CGFloat) { move(to: CGPoint(x: x, y: y)) }
    mutating func line(_ x: CGFloat, _ y: CGFloat) { addLine(to: CGPoint(x: x, y: y)) }
    mutating func quad(_ a: CGFloat, _ b: CGFloat, _ x: CGFloat, _ y: CGFloat) {
        addQuadCurve(to: CGPoint(x: x, y: y), control: CGPoint(x: a, y: b))
    }
    mutating func curve(_ a: CGFloat, _ b: CGFloat, _ c: CGFloat, _ d: CGFloat, _ x: CGFloat, _ y: CGFloat) {
        addCurve(to: CGPoint(x: x, y: y), control1: CGPoint(x: a, y: b), control2: CGPoint(x: c, y: d))
    }
}

private extension GraphicsContext {
    func shade(_ path: Path, colors: [Color], start: CGPoint, end: CGPoint) {
        fill(path, with: .linearGradient(Gradient(colors: colors), startPoint: start, endPoint: end))
    }
    func rule(_ path: Path, color: Color, width: CGFloat = 2) {
        stroke(path, with: .color(color), style: StrokeStyle(lineWidth: width, lineCap: .round, lineJoin: .round))
    }
}
