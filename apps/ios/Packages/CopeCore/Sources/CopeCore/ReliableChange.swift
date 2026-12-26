import Foundation

/// Calm, non-alarmist Reliable Change Index interpretation (Wave 5.1 / 5.3).
/// PHQ-9 MCID = 5 pts (remission < 5); GAD-7 MCID = 4 pts (remission < 5); ASRM >= 6 elevated.
public enum ReliableChangeStatus: String, Equatable, Sendable {
    case remission
    case improved
    case stable
    case severe
    case notOnTrack = "not_on_track"
}

public struct ReliableChangeAssessment: Equatable, Sendable {
    public let status: ReliableChangeStatus
    public let delta: Int?
    public let summary: String

    public init(status: ReliableChangeStatus, delta: Int?, summary: String) {
        self.status = status
        self.delta = delta
        self.summary = summary
    }
}

public enum ReliableChange {
    public static func evaluate(
        scale: AssessmentScale,
        latestScore: Int,
        previousScore: Int?
    ) -> ReliableChangeAssessment {
        let delta = previousScore.map { latestScore - $0 }

        switch scale {
        case .phq9:
            return interpret(
                latest: latestScore,
                delta: delta,
                mcid: 5,
                remissionBelow: 5,
                severeCutoff: 20,
                elevatedCutoff: nil
            )
        case .gad7:
            return interpret(
                latest: latestScore,
                delta: delta,
                mcid: 4,
                remissionBelow: 5,
                severeCutoff: 15,
                elevatedCutoff: nil
            )
        case .asrm:
            return interpret(
                latest: latestScore,
                delta: delta,
                mcid: 4,
                remissionBelow: 6,
                severeCutoff: nil,
                elevatedCutoff: ClinicalScoring.asrmPositiveScreenCutoff
            )
        default:
            if let delta, delta < 0 {
                return ReliableChangeAssessment(
                    status: .improved,
                    delta: delta,
                    summary: "Down \(abs(delta)) points since last time. Your care team can review this with you."
                )
            } else if let delta, delta > 0 {
                return ReliableChangeAssessment(
                    status: .stable,
                    delta: delta,
                    summary: "Up \(delta) points since last time. Worth mentioning at your next visit."
                )
            }
            return ReliableChangeAssessment(
                status: .stable,
                delta: delta,
                summary: "Recorded and ready to share with your care team."
            )
        }
    }

    private static func interpret(
        latest: Int,
        delta: Int?,
        mcid: Int,
        remissionBelow: Int,
        severeCutoff: Int?,
        elevatedCutoff: Int?
    ) -> ReliableChangeAssessment {
        if let cutoff = elevatedCutoff, latest >= cutoff {
            return ReliableChangeAssessment(
                status: .notOnTrack,
                delta: delta,
                summary: "Elevated energy or activation noticed. Consider sharing this with your care team soon."
            )
        }
        if let delta, delta >= mcid {
            return ReliableChangeAssessment(
                status: .notOnTrack,
                delta: delta,
                summary: "Up \(delta) points since last time. Thank you for checking in — your care team can support you."
            )
        }
        if let delta, delta <= -mcid, latest < remissionBelow {
            return ReliableChangeAssessment(
                status: .remission,
                delta: delta,
                summary: "Down \(abs(delta)) points since last time and in the minimal range — meaningful progress."
            )
        }
        if let delta, delta <= -mcid {
            return ReliableChangeAssessment(
                status: .improved,
                delta: delta,
                summary: "Down \(abs(delta)) points since last time — meaningful progress."
            )
        }
        if let severeCutoff, latest >= severeCutoff {
            return ReliableChangeAssessment(
                status: .severe,
                delta: delta,
                summary: "Things have felt very heavy lately. Thank you for checking in — your care team can support you."
            )
        }
        if delta == nil {
            return ReliableChangeAssessment(
                status: .stable,
                delta: nil,
                summary: "Recorded and ready to share with your care team."
            )
        }
        return ReliableChangeAssessment(
            status: .stable,
            delta: delta,
            summary: "Steady since your last check-in. Recorded for your care team."
        )
    }
}
