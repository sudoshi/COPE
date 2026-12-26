import Foundation

/// Canonical clinical assessment scales matching `@cope/shared` (`ASSESSMENT_SCALE_VALUES`).
public enum AssessmentScale: String, CaseIterable, Codable, Sendable, Identifiable {
    case phq9 = "PHQ-9"
    case gad7 = "GAD-7"
    case asrm = "ASRM"
    case isi = "ISI"
    case cssrs = "C-SSRS"
    case whodas = "WHODAS"
    case qidsSr = "QIDS-SR"

    public var id: String { rawValue }
}

/// Machine-readable reason a scorer rejected its input (mirrors `ScoringErrorCode` in TS).
public enum ScoringErrorCode: String, Equatable, Sendable {
    case invalidItemCount = "INVALID_ITEM_COUNT"
    case invalidItemKey = "INVALID_ITEM_KEY"
    case invalidItemValue = "INVALID_ITEM_VALUE"
    case itemOutOfRange = "ITEM_OUT_OF_RANGE"
    case unknownScale = "UNKNOWN_SCALE"
}

/// Typed scoring error thrown on any malformed input (DG-1 patient-safety contract).
public struct ScoringError: Error, Equatable, Sendable, CustomStringConvertible {
    public let scale: String
    public let code: ScoringErrorCode
    public let message: String

    public init(scale: String, code: ScoringErrorCode, message: String) {
        self.scale = scale
        self.code = code
        self.message = message
    }

    public var description: String {
        "[\(scale)] \(code.rawValue): \(message)"
    }
}

/// Derived boolean clinical flags; compared with strict equality across platforms.
public struct ScoreFlags: Codable, Equatable, Sendable {
    public let suicidalIdeationItemPositive: Bool?
    public let positiveScreen: Bool?

    public init(
        suicidalIdeationItemPositive: Bool? = nil,
        positiveScreen: Bool? = nil
    ) {
        self.suicidalIdeationItemPositive = suicidalIdeationItemPositive
        self.positiveScreen = positiveScreen
    }

    enum CodingKeys: String, CodingKey {
        case suicidalIdeationItemPositive = "suicidal_ideation_item_positive"
        case positiveScreen = "positive_screen"
    }

    /// True when the instrument warrants an immediate inline Safety Handoff.
    public var requiresSafetyHandoff: Bool {
        suicidalIdeationItemPositive == true
    }
}

/// Canonical scoring output matching `@cope/shared` `ScoreResult`.
public struct ScoreResult: Codable, Equatable, Sendable {
    public let total: Int
    public let band: String
    public let flags: ScoreFlags
    public let metadata: [String: Double]?

    public init(
        total: Int,
        band: String,
        flags: ScoreFlags,
        metadata: [String: Double]? = nil
    ) {
        self.total = total
        self.band = band
        self.flags = flags
        self.metadata = metadata
    }
}

/// Cross-platform clinical assessment scorer (plan Phase 0.2 / Wave 5.1 / DG-1).
/// Must pass 100% of `packages/shared/fixtures/scoring/*.json`.
public enum ClinicalScoring {
    public static let asrmPositiveScreenCutoff = 6
    public static let whodasMaxTotal = 48

    /// Scores integer item responses keyed `"q1"`…`"qN"`.
    public static func scoreAssessment(
        scale: AssessmentScale,
        itemResponses: [String: Int]
    ) throws -> ScoreResult {
        let numeric = itemResponses.mapValues(Double.init)
        return try scoreAssessment(scale: scale.rawValue, itemResponses: numeric)
    }

    /// Scores raw numeric responses (used by conformance tests to reject non-integers like `1.5`).
    public static func scoreAssessment(
        scale rawScale: String,
        itemResponses: [String: Double]
    ) throws -> ScoreResult {
        guard let scale = AssessmentScale(rawValue: rawScale) else {
            throw ScoringError(
                scale: rawScale,
                code: .unknownScale,
                message: "no scorer registered for scale \"\(rawScale)\""
            )
        }

        switch scale {
        case .phq9: return try scorePhq9(itemResponses)
        case .gad7: return try scoreGad7(itemResponses)
        case .asrm: return try scoreAsrm(itemResponses)
        case .isi: return try scoreIsi(itemResponses)
        case .cssrs: return try scoreCssrs(itemResponses)
        case .whodas: return try scoreWhodas(itemResponses)
        case .qidsSr: return try scoreQidsSr(itemResponses)
        }
    }

    /// True when a scored instrument mandates presenting the inline Safety Handoff.
    public static func requiresSafetyHandoff(scale: AssessmentScale, result: ScoreResult) -> Bool {
        if result.flags.suicidalIdeationItemPositive == true { return true }
        if scale == .cssrs && result.flags.positiveScreen == true { return true }
        return false
    }

    // MARK: - Strict Validation

    private static func requireItems(
        scale: String,
        responses: [String: Double],
        count: Int,
        min: Int,
        max: Int
    ) throws -> [Int] {
        if responses.count != count {
            throw ScoringError(
                scale: scale,
                code: .invalidItemCount,
                message: "expected \(count) item responses, received \(responses.count)"
            )
        }

        var values: [Int] = []
        values.reserveCapacity(count)

        for i in 1...count {
            let key = "q\(i)"
            guard let raw = responses[key] else {
                throw ScoringError(
                    scale: scale,
                    code: .invalidItemKey,
                    message: "missing item response \"\(key)\""
                )
            }
            guard raw.isFinite, raw.rounded(.towardZero) == raw else {
                throw ScoringError(
                    scale: scale,
                    code: .invalidItemValue,
                    message: "\(key) must be an integer, received \(raw)"
                )
            }
            let intVal = Int(raw)
            if intVal < min || intVal > max {
                throw ScoringError(
                    scale: scale,
                    code: .itemOutOfRange,
                    message: "\(key) must be between \(min) and \(max), received \(intVal)"
                )
            }
            values.append(intVal)
        }

        return values
    }

    // MARK: - Instrument Scorers

    private static func scorePhq9(_ responses: [String: Double]) throws -> ScoreResult {
        let items = try requireItems(scale: "PHQ-9", responses: responses, count: 9, min: 0, max: 3)
        let total = items.reduce(0, +)
        let band: String
        switch total {
        case 20...: band = "severe"
        case 15...: band = "moderately_severe"
        case 10...: band = "moderate"
        case 5...: band = "mild"
        default: band = "minimal"
        }
        return ScoreResult(
            total: total,
            band: band,
            flags: ScoreFlags(suicidalIdeationItemPositive: items[8] > 0)
        )
    }

    private static func scoreGad7(_ responses: [String: Double]) throws -> ScoreResult {
        let items = try requireItems(scale: "GAD-7", responses: responses, count: 7, min: 0, max: 3)
        let total = items.reduce(0, +)
        let band: String
        switch total {
        case ...4: band = "minimal"
        case ...9: band = "mild"
        case ...14: band = "moderate"
        default: band = "severe"
        }
        return ScoreResult(total: total, band: band, flags: ScoreFlags())
    }

    private static func scoreAsrm(_ responses: [String: Double]) throws -> ScoreResult {
        let items = try requireItems(scale: "ASRM", responses: responses, count: 5, min: 0, max: 4)
        let total = items.reduce(0, +)
        let positive = total >= asrmPositiveScreenCutoff
        return ScoreResult(
            total: total,
            band: positive ? "high_probability" : "low_probability",
            flags: ScoreFlags(positiveScreen: positive)
        )
    }

    private static func scoreIsi(_ responses: [String: Double]) throws -> ScoreResult {
        let items = try requireItems(scale: "ISI", responses: responses, count: 7, min: 0, max: 4)
        let total = items.reduce(0, +)
        let band: String
        switch total {
        case ...7: band = "no_clinically_significant_insomnia"
        case ...14: band = "subthreshold"
        case ...21: band = "moderate"
        default: band = "severe"
        }
        return ScoreResult(total: total, band: band, flags: ScoreFlags())
    }

    private static func scoreCssrs(_ responses: [String: Double]) throws -> ScoreResult {
        let count = responses.count
        guard count == 4 || count == 6 else {
            throw ScoringError(
                scale: "C-SSRS",
                code: .invalidItemCount,
                message: "expected 4 or 6 item responses, received \(count)"
            )
        }
        let items = try requireItems(scale: "C-SSRS", responses: responses, count: count, min: 0, max: 1)
        let total = items.reduce(0, +)
        let q5 = count > 4 ? items[4] : 0
        let q6 = count > 5 ? items[5] : 0

        let band: String
        if items[3] > 0 || q5 > 0 || q6 > 0 {
            band = "high"
        } else if items[2] > 0 {
            band = "moderate"
        } else if items[0] > 0 || items[1] > 0 {
            band = "low"
        } else {
            band = "none"
        }
        return ScoreResult(
            total: total,
            band: band,
            flags: ScoreFlags(positiveScreen: total > 0)
        )
    }

    private static func scoreWhodas(_ responses: [String: Double]) throws -> ScoreResult {
        let items = try requireItems(scale: "WHODAS", responses: responses, count: 12, min: 0, max: 4)
        let total = items.reduce(0, +)
        // Match JS Math.round((total / 48) * 1000) / 10 (round half toward +infinity)
        let percent = floor((Double(total) / Double(whodasMaxTotal)) * 1000.0 + 0.5) / 10.0

        let band: String
        switch total {
        case ...4: band = "none"
        case ...14: band = "mild"
        case ...24: band = "moderate"
        case ...36: band = "severe"
        default: band = "extreme"
        }
        return ScoreResult(
            total: total,
            band: band,
            flags: ScoreFlags(),
            metadata: ["percent": percent]
        )
    }

    private static func scoreQidsSr(_ responses: [String: Double]) throws -> ScoreResult {
        let items = try requireItems(scale: "QIDS-SR", responses: responses, count: 16, min: 0, max: 3)
        let sleep = max(items[0], items[1], items[2], items[3])
        let appetite = max(items[5], items[6], items[7], items[8])
        let psychomotor = max(items[14], items[15])
        let total = sleep + items[4] + appetite + items[9] + items[10] + items[11] + items[12] + items[13] + psychomotor

        let band: String
        switch total {
        case ...5: band = "none"
        case ...10: band = "mild"
        case ...15: band = "moderate"
        case ...20: band = "severe"
        default: band = "very_severe"
        }
        return ScoreResult(
            total: total,
            band: band,
            flags: ScoreFlags(suicidalIdeationItemPositive: items[11] > 0)
        )
    }
}
