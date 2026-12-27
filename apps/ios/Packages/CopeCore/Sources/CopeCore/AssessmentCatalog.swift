import Foundation

public struct AssessmentOption: Identifiable, Equatable, Sendable {
    public let value: Int
    public let label: String
    public var id: Int { value }

    public init(value: Int, label: String) {
        self.value = value
        self.label = label
    }
}

public struct AssessmentItemDefinition: Identifiable, Equatable, Sendable {
    public let key: String
    public let prompt: String
    public let options: [AssessmentOption]
    public var id: String { key }

    public init(key: String, prompt: String, options: [AssessmentOption]) {
        self.key = key
        self.prompt = prompt
        self.options = options
    }
}

public struct AssessmentInstrumentDefinition: Identifiable, Equatable, Sendable {
    public let scale: AssessmentScale
    public let patientTitle: String
    public let timeframe: String
    public let attribution: String
    public let items: [AssessmentItemDefinition]
    public var id: String { scale.rawValue }

    public init(
        scale: AssessmentScale,
        patientTitle: String,
        timeframe: String,
        attribution: String,
        items: [AssessmentItemDefinition]
    ) {
        self.scale = scale
        self.patientTitle = patientTitle
        self.timeframe = timeframe
        self.attribution = attribution
        self.items = items
    }
}

/// Validated item definitions for all 7 core instruments (`PHQ-9`, `GAD-7`, `ASRM`, `ISI`, `C-SSRS`, `WHODAS`, `QIDS-SR`).
/// Patient-facing headers use calm, plain-language names while preserving exact validated items, wire codes, and instrument attributions.
public enum AssessmentCatalog {
    private static let freq0to3: [AssessmentOption] = [
        .init(value: 0, label: "Not at all"),
        .init(value: 1, label: "Several days"),
        .init(value: 2, label: "More than half the days"),
        .init(value: 3, label: "Nearly every day"),
    ]

    private static let severity0to4: [AssessmentOption] = [
        .init(value: 0, label: "None"),
        .init(value: 1, label: "Mild"),
        .init(value: 2, label: "Moderate"),
        .init(value: 3, label: "Severe"),
        .init(value: 4, label: "Very severe"),
    ]

    private static let difficulty0to4: [AssessmentOption] = [
        .init(value: 0, label: "None"),
        .init(value: 1, label: "Mild"),
        .init(value: 2, label: "Moderate"),
        .init(value: 3, label: "Severe"),
        .init(value: 4, label: "Extreme / cannot do"),
    ]

    private static let yesNo0to1: [AssessmentOption] = [
        .init(value: 0, label: "No"),
        .init(value: 1, label: "Yes"),
    ]

    private static let qids0to3: [AssessmentOption] = [
        .init(value: 0, label: "None / usual"),
        .init(value: 1, label: "Mild"),
        .init(value: 2, label: "Moderate"),
        .init(value: 3, label: "Severe"),
    ]

    /// Canonical plain-language title for any wire scale identifier (case-insensitive), free of clinical acronyms.
    public static func patientTitle(for scaleCode: String) -> String {
        let normalized = scaleCode.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
        switch normalized {
        case "PHQ-9", "PHQ9":
            return "Mood check-in"
        case "GAD-7", "GAD7":
            return "Anxiety check-in"
        case "ASRM":
            return "Energy and pace check-in"
        case "ISI":
            return "Sleep check-in"
        case "C-SSRS", "CSSRS":
            return "Safety and support check-in"
        case "WHODAS", "WHODAS 2.0":
            return "Daily life check-in"
        case "QIDS-SR", "QIDSSR", "QIDS-SR16":
            return "Mood symptoms check-in"
        default:
            return "Care-team check-in"
        }
    }

    public static func definition(for scale: AssessmentScale) -> AssessmentInstrumentDefinition {
        switch scale {
        case .phq9:
            let prompts = [
                "Little interest or pleasure in doing things",
                "Feeling down, depressed, or hopeless",
                "Trouble falling or staying asleep, or sleeping too much",
                "Feeling tired or having little energy",
                "Poor appetite or overeating",
                "Feeling bad about yourself — or that you are a failure or have let yourself or your family down",
                "Trouble concentrating on things, such as reading or watching television",
                "Moving or speaking so slowly that other people could have noticed — or being fidgety or restless",
                "Thoughts that you would be better off dead, or thoughts of hurting yourself in some way",
            ]
            return AssessmentInstrumentDefinition(
                scale: .phq9,
                patientTitle: "Mood check-in",
                timeframe: "Over the last 2 weeks, how often have you been bothered by the following?",
                attribution: "Validated instrument: Patient Health Questionnaire-9 (Kroenke, Spitzer & Williams).",
                items: prompts.enumerated().map { .init(key: "q\($0.offset + 1)", prompt: $0.element, options: freq0to3) }
            )

        case .gad7:
            let prompts = [
                "Feeling nervous, anxious, or on edge",
                "Not being able to stop or control worrying",
                "Worrying too much about different things",
                "Trouble relaxing",
                "Being so restless that it is hard to sit still",
                "Becoming easily annoyed or irritable",
                "Feeling afraid as if something awful might happen",
            ]
            return AssessmentInstrumentDefinition(
                scale: .gad7,
                patientTitle: "Anxiety check-in",
                timeframe: "Over the last 2 weeks, how often have you been bothered by the following?",
                attribution: "Validated instrument: Generalized Anxiety Disorder-7 (Spitzer, Kroenke, Williams & Löwe).",
                items: prompts.enumerated().map { .init(key: "q\($0.offset + 1)", prompt: $0.element, options: freq0to3) }
            )

        case .asrm:
            let items: [(String, [String])] = [
                ("Mood elevation", ["Usual mood", "Occasionally happier", "Often happier", "Much happier most of the time", "Extremely happy / euphoric all the time"]),
                ("Self-confidence", ["Usual confidence", "Occasionally more confident", "Often more confident", "Much more confident most of the time", "Extremely confident all the time"]),
                ("Need for sleep", ["Usual sleep need", "Occasionally need less sleep", "Often need less sleep", "Frequently need much less sleep", "Can go all day and night without feeling tired"]),
                ("Talkativeness", ["Usual amount", "Occasionally talk more", "Often talk more", "Frequently talk much more", "Talk constantly and cannot be interrupted"]),
                ("Activity level", ["Usual activity", "Occasionally more active", "Often more active", "Frequently much more active", "Constantly active or on the go"]),
            ]
            return AssessmentInstrumentDefinition(
                scale: .asrm,
                patientTitle: "Energy and pace check-in",
                timeframe: "Choose the statement that best describes how you have felt over the past week.",
                attribution: "Validated instrument: Altman Self-Rating Mania Scale (Altman, Hedeker, Peterson & Davis).",
                items: items.enumerated().map { idx, entry in
                    .init(
                        key: "q\(idx + 1)",
                        prompt: entry.0,
                        options: entry.1.enumerated().map { .init(value: $0.offset, label: $0.element) }
                    )
                }
            )

        case .isi:
            let prompts = [
                "Difficulty falling asleep",
                "Difficulty staying asleep",
                "Problems waking up too early",
                "How dissatisfied are you with your current sleep pattern?",
                "How noticeable to others do you think your sleep problem is?",
                "How worried or distressed are you about your current sleep problem?",
                "To what extent does your sleep problem interfere with your daily functioning?",
            ]
            return AssessmentInstrumentDefinition(
                scale: .isi,
                patientTitle: "Sleep check-in",
                timeframe: "Rate your sleep over the last 2 weeks.",
                attribution: "Validated instrument: Insomnia Severity Index (Morin; Bastien, Vallières & Morin).",
                items: prompts.enumerated().map { .init(key: "q\($0.offset + 1)", prompt: $0.element, options: severity0to4) }
            )

        case .cssrs:
            let prompts = [
                "Have you wished you were dead or wished you could go to sleep and not wake up?",
                "Have you actually had any thoughts of killing yourself?",
                "Have you been thinking about how you might do this?",
                "Have you had these thoughts and had some intention of acting on them?",
                "Have you started to work out or worked out the details of how to kill yourself, and do you intend to carry out this plan?",
                "Have you ever done anything, started to do anything, or prepared to do anything to end your life?",
            ]
            return AssessmentInstrumentDefinition(
                scale: .cssrs,
                patientTitle: "Safety and support check-in",
                timeframe: "Answer honestly — free, confidential support is always one tap away.",
                attribution: "Validated instrument: Columbia-Suicide Severity Rating Scale Screener (Posner et al., The Research Foundation for Mental Hygiene, Inc.).",
                items: prompts.enumerated().map { .init(key: "q\($0.offset + 1)", prompt: $0.element, options: yesNo0to1) }
            )

        case .whodas:
            let prompts = [
                "Standing for long periods such as 30 minutes",
                "Taking care of your household responsibilities",
                "Learning a new task",
                "Joining in community activities",
                "How much have you been emotionally affected by your health problems?",
                "Concentrating on doing something for ten minutes",
                "Walking a long distance such as a kilometer (or equivalent)",
                "Washing your whole body",
                "Getting dressed",
                "Dealing with people you do not know",
                "Maintaining a friendship",
                "Your day-to-day work or school",
            ]
            return AssessmentInstrumentDefinition(
                scale: .whodas,
                patientTitle: "Daily life check-in",
                timeframe: "In the past 30 days, how much difficulty did you have with the following?",
                attribution: "Validated instrument: WHO Disability Assessment Schedule 2.0 (© World Health Organization).",
                items: prompts.enumerated().map { .init(key: "q\($0.offset + 1)", prompt: $0.element, options: difficulty0to4) }
            )

        case .qidsSr:
            let prompts = [
                "Falling asleep",
                "Sleep during the night",
                "Waking up too early",
                "Sleeping too much",
                "Feeling sad",
                "Decreased appetite",
                "Increased appetite",
                "Decreased weight (within the last two weeks)",
                "Increased weight (within the last two weeks)",
                "Concentration / decision making",
                "View of myself",
                "Thoughts of death or suicide",
                "General interest",
                "Energy level",
                "Feeling slowed down",
                "Feeling restless",
            ]
            return AssessmentInstrumentDefinition(
                scale: .qidsSr,
                patientTitle: "Mood symptoms check-in",
                timeframe: "Select the level that best describes you over the past 7 days.",
                attribution: "Validated instrument: Quick Inventory of Depressive Symptomatology, Self-Report (Rush et al.).",
                items: prompts.enumerated().map { .init(key: "q\($0.offset + 1)", prompt: $0.element, options: qids0to3) }
            )
        }
    }
}
