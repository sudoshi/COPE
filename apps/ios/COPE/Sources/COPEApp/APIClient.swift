import Foundation
@preconcurrency import COPEOpenAPI

struct AuthSession: Equatable {
    let userID: UUID
    let email: String
    let role: String
    let organizationID: UUID
    let patientID: UUID?
}

enum AuthFlowResult: Equatable {
    case authenticated(AuthSession)
    case mfaRequired(partialToken: String)
}

struct PatientRegistration: Equatable {
    let inviteToken: String
    let email: String
    let password: String
    let firstName: String
    let lastName: String
    let dateOfBirth: String
    let timezone: String
}

struct PatientIntakeUpdate: Equatable {
    let primaryConcern: String?
    let emergencyContactName: String?
    let emergencyContactPhone: String?
    let emergencyContactRelationship: String?
    let markComplete: Bool
}

enum MedicationFrequencyOption: String, CaseIterable, Identifiable {
    case onceDailyMorning = "once_daily_morning"
    case onceDailyEvening = "once_daily_evening"
    case onceDailyBedtime = "once_daily_bedtime"
    case twiceDaily = "twice_daily"
    case threeTimesDaily = "three_times_daily"
    case asNeeded = "as_needed"
    case weekly = "weekly"
    case other = "other"

    var id: String { rawValue }

    var label: String {
        switch self {
        case .onceDailyMorning:
            return "Morning"
        case .onceDailyEvening:
            return "Evening"
        case .onceDailyBedtime:
            return "Bedtime"
        case .twiceDaily:
            return "Twice daily"
        case .threeTimesDaily:
            return "Three times daily"
        case .asNeeded:
            return "As needed"
        case .weekly:
            return "Weekly"
        case .other:
            return "Other"
        }
    }

    var apiValue: ApiV1MedicationsPostRequest.Frequency {
        switch self {
        case .onceDailyMorning:
            return .onceDailyMorning
        case .onceDailyEvening:
            return .onceDailyEvening
        case .onceDailyBedtime:
            return .onceDailyBedtime
        case .twiceDaily:
            return .twiceDaily
        case .threeTimesDaily:
            return .threeTimesDaily
        case .asNeeded:
            return .asNeeded
        case .weekly:
            return .weekly
        case .other:
            return .other
        }
    }
}

struct MedicationSetupDraft: Equatable {
    let medicationName: String
    let dose: Double?
    let doseUnit: String?
    let frequency: MedicationFrequencyOption
    let frequencyOther: String?
    let instructions: String?
}

struct OnboardingCatalogueItem: Equatable, Hashable, Identifiable {
    let id: UUID
    let name: String
    let category: String?
    let isSafetySymptom: Bool
    let hasQualityRating: Bool
}

struct TrackingProfile: Decodable, Equatable {
    let bipolarPoleEnabled: Bool
    let bipolarPoleSource: String
    let bipolarPoleOptIn: Bool
    let checkInModeDefault: String
    let amPmSplitEnabled: Bool
    let remindersPausedUntil: String?
    let revision: Int

    private enum CodingKeys: String, CodingKey {
        case bipolarPoleEnabled = "bipolar_pole_enabled"
        case bipolarPoleSource = "bipolar_pole_source"
        case bipolarPoleOptIn = "bipolar_pole_opt_in"
        case checkInModeDefault = "check_in_mode_default"
        case amPmSplitEnabled = "am_pm_split_enabled"
        case remindersPausedUntil = "reminders_paused_until"
        case revision
    }

    // The server owns effective flags and their source. Never round-trip those
    // or unrelated settings in a patient's preference update.
    static func patch(bipolarPoleOptIn: Bool, defaultMode: String, baseRevision: Int) throws -> ApiV1PatientsMePatchRequest {
        guard let mode = ApiV1PatientsMePatchRequestTrackingProfile.CheckInModeDefault(rawValue: defaultMode),
              mode != .unknownDefaultOpenApi, baseRevision > 0 else {
            throw APIClientError.invalidTrackingPreference
        }
        return .init(trackingProfile: .init(
            bipolarPoleOptIn: bipolarPoleOptIn, checkInModeDefault: mode, baseRevision: baseRevision
        ))
    }
}

struct PatientProfileSummary: Decodable, Equatable {
    let id: String
    let firstName: String
    let lastName: String
    let preferredName: String?
    let email: String?
    let status: String
    let riskLevel: String
    let trackingStreak: Int
    let longestStreak: Int
    let lastCheckinAt: String?
    let timezone: String
    let onboardingComplete: Bool
    let role: String
    var trackingProfile: TrackingProfile? = nil

    var displayName: String {
        if let preferredName, !preferredName.isEmpty {
            return preferredName
        }
        return "\(firstName) \(lastName)"
    }

    private enum CodingKeys: String, CodingKey {
        case id
        case firstName = "first_name"
        case lastName = "last_name"
        case preferredName = "preferred_name"
        case email
        case status
        case riskLevel = "risk_level"
        case trackingStreak = "tracking_streak"
        case longestStreak = "longest_streak"
        case lastCheckinAt = "last_checkin_at"
        case timezone
        case onboardingComplete = "onboarding_complete"
        case trackingProfile = "tracking_profile"
        case role
    }
}

struct DailyEntrySummary: Decodable, Equatable, Identifiable {
    let id: String
    let entryDate: String
    let mood: Int?
    let submittedAt: String?
    let completionPct: Int?
    let coreComplete: Bool?
    let wellnessComplete: Bool?
    let triggersComplete: Bool?
    let symptomsComplete: Bool?
    let journalComplete: Bool?
    var revision: Int? = nil
    var checkInMode: String? = nil
    var sleepHours: Double? = nil
    var sleepQuality: Int? = nil
    var sleepLatencyMinutes: Int? = nil

    var isSubmitted: Bool {
        submittedAt != nil
    }

    private enum CodingKeys: String, CodingKey {
        case id
        case entryDate = "entry_date"
        case mood
        case submittedAt = "submitted_at"
        case completionPct = "completion_pct"
        case coreComplete = "core_complete"
        case wellnessComplete = "wellness_complete"
        case triggersComplete = "triggers_complete"
        case symptomsComplete = "symptoms_complete"
        case journalComplete = "journal_complete"
        case revision
        case checkInMode = "check_in_mode"
        case sleepHours = "sleep_hours"
        case sleepQuality = "sleep_quality"
        case sleepLatencyMinutes = "sleep_latency_minutes"
    }
}

struct DailyEntryWriteResult: Decodable, Equatable {
    let id: String
    let entryDate: String

    var revision: Int? = nil

    private enum CodingKeys: String, CodingKey {
        case revision
        case id
        case entryDate = "entry_date"
    }
}

struct DailyEntrySubmitResult: Decodable, Equatable {
    let id: String
    let submittedAt: String?

    var revision: Int? = nil

    private enum CodingKeys: String, CodingKey {
        case revision
        case id
        case submittedAt = "submitted_at"
    }
}

struct DailyEntryDraft: Codable, Equatable {
    let entryDate: String
    let moodScore: Int?
    let sleepHours: Double?
    let anxietyScore: Int?
    let stressScore: Int?
    let suicidalIdeation: Int?
    let notes: String?
    // Missing keys decode to nil for encrypted drafts from earlier releases.
    var checkInMode: String?
    var clientMutationId: UUID?
    var baseRevision: Int?
    var sleepQuality: Int?
    var sleepLatencyMinutes: Int?
    var energyScore: Int?
    var anhedoniaScore: Int?
    var maniaScore: Int?
    var racingThoughts: Bool?
    var decreasedSleepNeed: Bool?
    var feelingCodes: [String]?
    var bodyRegionCodes: [String]?
    var bodyAllOver: Bool?
    var triggerSeverities: [String: Int]?

    private static func validCodes(_ codes: [String]?) -> Bool {
        guard let codes else { return true }
        return codes.count <= 20 && codes.allSatisfy { $0.wholeMatch(of: /[a-z0-9_]{1,40}/) != nil }
    }

    /// Never silently round, truncate or reinterpret an answer during replay.
    func makeRequest() throws -> ApiV1DailyEntriesPostRequest {
        let mode = checkInMode.flatMap(ApiV1DailyEntriesPostRequest.CheckInMode.init(rawValue:))
        let scores = [moodScore, anxietyScore, stressScore, energyScore, anhedoniaScore, maniaScore]
        let modeSatisfied: Bool = switch mode {
        case .heavyDay: moodScore == nil
        case .quick: moodScore != nil || sleepHours != nil
        default: moodScore != nil
        }
        guard checkInMode == nil || (mode != nil && mode != .unknownDefaultOpenApi),
              modeSatisfied,
              scores.compactMap({ $0 }).allSatisfy({ (1...10).contains($0) }),
              baseRevision.map({ $0 >= 0 }) ?? true,
              suicidalIdeation.map({ (0...3).contains($0) }) ?? true,
              sleepHours.map({ (0...24).contains($0) && $0.truncatingRemainder(dividingBy: 0.25) == 0 }) ?? true,
              sleepQuality.map({ (1...5).contains($0) }) ?? true,
              sleepLatencyMinutes.map({ (0...720).contains($0) }) ?? true,
              Self.validCodes(feelingCodes), Self.validCodes(bodyRegionCodes),
              (triggerSeverities?.count ?? 0) <= 20,
              (notes?.utf16.count ?? 0) <= 1000 else {
            throw APIClientError.invalidDailyEntry
        }
        var seen = Set<UUID>()
        let triggers = try triggerSeverities?.sorted(by: { $0.key < $1.key }).map { pair in
            guard let id = UUID(uuidString: pair.key), seen.insert(id).inserted,
                  (1...10).contains(pair.value) else { throw APIClientError.invalidDailyEntry }
            return ApiV1DailyEntriesPostRequestTriggersInner(triggerId: id, severity: pair.value)
        }
        return ApiV1DailyEntriesPostRequest(
            entryDate: entryDate, checkInMode: mode, clientMutationId: clientMutationId,
            baseRevision: baseRevision, moodScore: moodScore, sleepHours: sleepHours,
            sleepQuality: sleepQuality, sleepLatencyMinutes: sleepLatencyMinutes,
            energyScore: energyScore, notes: notes, feelingCodes: feelingCodes,
            bodyRegionCodes: bodyRegionCodes, bodyAllOver: bodyAllOver, triggers: triggers,
            maniaScore: maniaScore, racingThoughts: racingThoughts, decreasedSleepNeed: decreasedSleepNeed,
            anxietyScore: anxietyScore, anhedoniaScore: anhedoniaScore,
            suicidalIdeation: suicidalIdeation, stressScore: stressScore
        )
    }

    private enum CodingKeys: String, CodingKey {
        case entryDate = "entry_date"
        case moodScore = "mood_score"
        case sleepHours = "sleep_hours"
        case anxietyScore = "anxiety_score"
        case stressScore = "stress_score"
        case suicidalIdeation = "suicidal_ideation"
        case notes
        case checkInMode = "check_in_mode"
        case clientMutationId = "client_mutation_id"
        case baseRevision = "base_revision"
        case sleepQuality = "sleep_quality"
        case sleepLatencyMinutes = "sleep_latency_minutes"
        case energyScore = "energy_score"
        case anhedoniaScore = "anhedonia_score"
        case maniaScore = "mania_score"
        case racingThoughts = "racing_thoughts"
        case decreasedSleepNeed = "decreased_sleep_need"
        case feelingCodes = "feeling_codes"
        case bodyRegionCodes = "body_region_codes"
        case bodyAllOver = "body_all_over"
        case triggerSeverities = "trigger_severities"
    }
}

struct AssessmentRequestCue: Equatable, Sendable {
    let requestID: UUID?
    let requestedAt: Date
    let requesterName: String?
    let title: String
    let clinicianNote: String?

    var formattedDate: String {
        requestedAt.formatted(date: .abbreviated, time: .omitted)
    }
}

struct PendingAssessment: Decodable, Equatable, Identifiable, Sendable {
    let scale: String
    let daysOverdue: Int
    let intervalDays: Int
    let patientTitle: String?
    let patientDescription: String?
    let clinicianLabel: String?
    let clinicianDescription: String?
    let sensitiveIntro: String?
    let requestID: UUID?
    let requestedAt: String?
    let requestedByDisplay: String?
    let clinicianNote: String?

    init(
        scale: String,
        daysOverdue: Int = 0,
        intervalDays: Int = 7,
        patientTitle: String? = nil,
        patientDescription: String? = nil,
        clinicianLabel: String? = nil,
        clinicianDescription: String? = nil,
        sensitiveIntro: String? = nil,
        requestID: UUID? = nil,
        requestedAt: String? = nil,
        requestedByDisplay: String? = nil,
        clinicianNote: String? = nil
    ) {
        self.scale = scale
        self.daysOverdue = daysOverdue
        self.intervalDays = intervalDays
        self.patientTitle = patientTitle
        self.patientDescription = patientDescription
        self.clinicianLabel = clinicianLabel
        self.clinicianDescription = clinicianDescription
        self.sensitiveIntro = sensitiveIntro
        self.requestID = requestID
        self.requestedAt = requestedAt
        self.requestedByDisplay = requestedByDisplay
        self.clinicianNote = clinicianNote
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        self.scale = try container.decode(String.self, forKey: .scale)
        self.daysOverdue = try container.decodeIfPresent(Int.self, forKey: .daysOverdue) ?? 0
        self.intervalDays = try container.decodeIfPresent(Int.self, forKey: .intervalDays) ?? 7
        self.patientTitle = try container.decodeIfPresent(String.self, forKey: .patientTitle)
        self.patientDescription = try container.decodeIfPresent(String.self, forKey: .patientDescription)
        self.clinicianLabel = try container.decodeIfPresent(String.self, forKey: .clinicianLabel)
        self.clinicianDescription = try container.decodeIfPresent(String.self, forKey: .clinicianDescription)
        self.sensitiveIntro = try container.decodeIfPresent(String.self, forKey: .sensitiveIntro)
        self.requestID = try? container.decode(UUID.self, forKey: .requestID)
        self.requestedAt = try container.decodeIfPresent(String.self, forKey: .requestedAt)
        self.requestedByDisplay = try container.decodeIfPresent(String.self, forKey: .requestedByDisplay)
        self.clinicianNote = try container.decodeIfPresent(String.self, forKey: .clinicianNote)
    }

    var id: String { scale }
    var display: AssessmentDisplayCopy {
        let fallback = AssessmentDisplayCopy.fallback(for: scale)
        return AssessmentDisplayCopy(
            patientTitle: AssessmentDisplayCopy.humanPatientTitle(for: scale, candidate: patientTitle),
            patientDescription: patientDescription?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty ?? fallback.patientDescription,
            clinicianLabel: clinicianLabel?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty ?? fallback.clinicianLabel,
            clinicianDescription: clinicianDescription?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty ?? fallback.clinicianDescription,
            sensitiveIntro: sensitiveIntro?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty ?? fallback.sensitiveIntro
        )
    }

    /// Surfaces care-team request context strictly when a valid `requested_at` ISO8601 timestamp proves an actual request.
    /// Routine interval-due rows (`days_overdue > 0` without `requested_at`) never trigger request or overdue copy.
    var requestCue: AssessmentRequestCue? {
        guard let timestamp = Self.parseISO8601(requestedAt) else { return nil }
        let name = Self.cleanSingleLine(requestedByDisplay, maxLength: 120)
        let title = name.map { "Requested by \($0)" } ?? "Requested by your care team"
        let note = Self.cleanNote(clinicianNote, maxLength: 240)
        return AssessmentRequestCue(
            requestID: requestID,
            requestedAt: timestamp,
            requesterName: name,
            title: title,
            clinicianNote: note
        )
    }

    func matchesSubmission(_ receipt: AssessmentSubmissionResult, submittedRequestID: UUID?) -> Bool {
        guard scale == receipt.scale else { return false }
        if requestID == nil && requestedAt == nil {
            // Routine entries may come from older servers without verification metadata.
            return submittedRequestID == nil && receipt.scoreVerified != false
        }
        guard let requestID, receipt.scoreVerified == true, receipt.requestFulfilled == true else { return false }
        return requestID == submittedRequestID
    }

    static func parseISO8601(_ rawValue: String?) -> Date? {
        guard let trimmed = rawValue?.trimmingCharacters(in: .whitespacesAndNewlines),
              !trimmed.isEmpty else { return nil }
        let fractional = ISO8601DateFormatter()
        fractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let parsed = fractional.date(from: trimmed) { return parsed }
        let standard = ISO8601DateFormatter()
        standard.formatOptions = [.withInternetDateTime]
        return standard.date(from: trimmed)
    }

    static func cleanSingleLine(_ rawValue: String?, maxLength: Int) -> String? {
        guard let rawValue else { return nil }
        let collapsed = rawValue
            .components(separatedBy: .whitespacesAndNewlines)
            .filter { !$0.isEmpty }
            .joined(separator: " ")
        guard !collapsed.isEmpty, collapsed.count <= maxLength else { return nil }
        return collapsed
    }

    private static func cleanNote(_ rawValue: String?, maxLength: Int) -> String? {
        guard let trimmed = rawValue?.trimmingCharacters(in: .whitespacesAndNewlines),
              !trimmed.isEmpty, trimmed.count <= maxLength else { return nil }
        return trimmed
    }

    private enum CodingKeys: String, CodingKey {
        case scale
        case daysOverdue = "days_overdue"
        case intervalDays = "interval_days"
        case patientTitle = "patient_title"
        case patientDescription = "patient_description"
        case clinicianLabel = "clinician_label"
        case clinicianDescription = "clinician_description"
        case sensitiveIntro = "sensitive_intro"
        case requestID = "request_id"
        case requestedAt = "requested_at"
        case requestedByDisplay = "requested_by_display"
        case clinicianNote = "clinician_note"
    }
}

struct AssessmentDisplayCopy: Equatable, Sendable {
    let patientTitle: String
    let patientDescription: String
    let clinicianLabel: String
    let clinicianDescription: String
    let sensitiveIntro: String?

    private static let clinicalAcronymTokens: [String] = [
        "PHQ-9", "PHQ9", "GAD-7", "GAD7", "ASRM", "ISI", "C-SSRS", "CSSRS", "WHODAS", "QIDS-SR", "QIDS"
    ]

    static func containsClinicalAcronym(_ text: String) -> Bool {
        let upper = text.uppercased()
        return clinicalAcronymTokens.contains { token in
            guard let range = upper.range(of: token) else { return false }
            let beforeOK = range.lowerBound == upper.startIndex || !upper[upper.index(before: range.lowerBound)].isLetter
            let afterOK = range.upperBound == upper.endIndex || !upper[range.upperBound].isLetter
            return beforeOK && afterOK
        }
    }

    static func humanPatientTitle(for scale: String, candidate: String? = nil) -> String {
        if let cleaned = candidate?.trimmingCharacters(in: .whitespacesAndNewlines),
           !cleaned.isEmpty,
           !containsClinicalAcronym(cleaned) {
            return cleaned
        }
        return fallback(for: scale).patientTitle
    }

    static func fallback(for scale: String) -> AssessmentDisplayCopy {
        let normalized = scale.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
        switch normalized {
        case "PHQ-9", "PHQ9":
            return AssessmentDisplayCopy(
                patientTitle: "Mood check-in",
                patientDescription: "A few questions about mood, energy, sleep, appetite, and thoughts over the past two weeks.",
                clinicianLabel: "PHQ-9",
                clinicianDescription: "Patient Health Questionnaire-9",
                sensitiveIntro: "Some questions may ask about hard thoughts. Answer as honestly as you can so your care team can support you."
            )
        case "GAD-7", "GAD7":
            return AssessmentDisplayCopy(
                patientTitle: "Anxiety check-in",
                patientDescription: "Questions about worry, nervousness, and feeling on edge.",
                clinicianLabel: "GAD-7",
                clinicianDescription: "Generalized Anxiety Disorder-7",
                sensitiveIntro: nil
            )
        case "ASRM":
            return AssessmentDisplayCopy(
                patientTitle: "Energy and pace check-in",
                patientDescription: "Questions about times when your energy, thoughts, sleep, or activity feel unusually sped up.",
                clinicianLabel: "ASRM",
                clinicianDescription: "Altman Self-Rating Mania Scale",
                sensitiveIntro: nil
            )
        case "C-SSRS", "CSSRS":
            return AssessmentDisplayCopy(
                patientTitle: "Safety and support check-in",
                patientDescription: "A few direct questions about whether you feel safe or have thoughts of self-harm.",
                clinicianLabel: "C-SSRS",
                clinicianDescription: "Columbia Suicide Severity Rating Scale",
                sensitiveIntro: "Some questions are direct because your safety matters. You can pause at any time."
            )
        case "ISI":
            return AssessmentDisplayCopy(
                patientTitle: "Sleep check-in",
                patientDescription: "Questions about sleep, rest, and how sleep is affecting your day.",
                clinicianLabel: "ISI",
                clinicianDescription: "Insomnia Severity Index",
                sensitiveIntro: nil
            )
        case "WHODAS", "WHODAS 2.0":
            return AssessmentDisplayCopy(
                patientTitle: "Daily life check-in",
                patientDescription: "Questions about how your health is affecting everyday tasks, relationships, and routines.",
                clinicianLabel: "WHODAS",
                clinicianDescription: "WHO Disability Assessment Schedule 2.0",
                sensitiveIntro: nil
            )
        case "QIDS-SR", "QIDSSR", "QIDS-SR16":
            return AssessmentDisplayCopy(
                patientTitle: "Mood symptoms check-in",
                patientDescription: "A more detailed check-in about mood, sleep, appetite, focus, and energy.",
                clinicianLabel: "QIDS-SR",
                clinicianDescription: "Quick Inventory of Depressive Symptomatology Self-Report",
                sensitiveIntro: "Some questions may ask about hard thoughts. Answer as honestly as you can so your care team can support you."
            )
        default:
            return AssessmentDisplayCopy(
                patientTitle: "Care-team check-in",
                patientDescription: "A short set of questions from your care team.",
                clinicianLabel: scale,
                clinicianDescription: scale,
                sensitiveIntro: nil
            )
        }
    }
}

struct AssessmentSubmissionResult: Decodable, Equatable, Identifiable {
    let id: String
    let scale: String
    let score: Int
    let completedAt: String
    let loincCode: String?
    let scoreVerified: Bool?
    var requestFulfilled: Bool? = nil

    private enum CodingKeys: String, CodingKey {
        case id
        case scale
        case score
        case completedAt = "completed_at"
        case loincCode = "loinc_code"
        case scoreVerified = "score_verified"
        case requestFulfilled = "request_fulfilled"
    }
}

enum PatientConsentType: String, CaseIterable, Identifiable {
    case shareWithClinician = "share_with_clinician"
    case shareJournalWithClinician = "share_journal_with_clinician"
    case researchParticipation = "research_participation"
    case dataExport = "data_export"
    case termsOfService = "terms_of_service"
    case privacyPolicy = "privacy_policy"
    case journalSharing = "journal_sharing"
    case dataResearch = "data_research"
    case aiInsights = "ai_insights"
    case emergencyContact = "emergency_contact"
    case pushNotifications = "push_notifications"

    var id: String { rawValue }
}

struct ConsentRecord: Equatable, Identifiable {
    let id: UUID
    let type: PatientConsentType?
    let rawType: String
    let granted: Bool
    let grantedAt: Date
    let expiresAt: Date?
    let revokedAt: Date?

    init(response: ApiV1ConsentGet200ResponseDataInner) {
        id = response.id
        rawType = response.consentType.rawValue
        type = PatientConsentType(rawValue: response.consentType.rawValue)
        granted = response.granted
        grantedAt = response.grantedAt
        expiresAt = response.expiresAt
        revokedAt = response.revokedAt
    }
}

struct SafetyResource: Codable, Equatable, Identifiable {
    let id: String
    let name: String
    let phone: String?
    let textTo: String?
    let textKeyword: String?
    let url: String?
    let description: String?
    let available247: Bool
    let type: String

    var urlValue: URL? {
        guard let url else { return nil }
        return URL(string: url)
    }

    private enum CodingKeys: String, CodingKey {
        case id
        case name
        case phone
        case textTo = "text_to"
        case textKeyword = "text_keyword"
        case url
        case description
        case available247 = "available_24_7"
        case type
    }
}

struct SafetyResourcesResponse: Codable, Equatable {
    let resources: [SafetyResource]
    let disclaimer: String?
}

struct SafetyPlanContact: Codable, Equatable, Hashable {
    let name: String?
    let phone: String?
    let relationship: String?
    let location: String?
    let note: String?

    private enum CodingKeys: String, CodingKey {
        case name
        case phone
        case relationship
        case location
        case note
    }
}

struct SafetyPlan: Codable, Equatable, Identifiable {
    let id: String
    var professionalContactName: String?
    var professionalContactPhone: String?
    var professionalContactAgency: String?
    var meansRestrictionNotes: String?
    let warningSigns: [String]
    let internalCopingStrategies: [String]
    let supportContacts: [SafetyPlanContact]
    let socialDistractions: [SafetyPlanContact]
    let crisisLinePhone: String?
    let crisisLineName: String?
    let erAddress: String?
    let emergencySteps: String?
    let reasonsForLiving: [String]
    let patientSignatureAt: String?
    let clinicianSignatureAt: String?
    let updatedAt: String?

    var isAcknowledged: Bool {
        patientSignatureAt != nil
    }

    private enum CodingKeys: String, CodingKey {
        case id
        case professionalContactName = "professional_contact_name"
        case professionalContactPhone = "professional_contact_phone"
        case professionalContactAgency = "professional_contact_agency"
        case meansRestrictionNotes = "means_restriction_notes"
        case warningSigns = "warning_signs"
        case internalCopingStrategies = "internal_coping_strategies"
        case supportContacts = "support_contacts"
        case socialDistractions = "social_distractions"
        case crisisLinePhone = "crisis_line_phone"
        case crisisLineName = "crisis_line_name"
        case erAddress = "er_address"
        case emergencySteps = "emergency_steps"
        case reasonsForLiving = "reasons_for_living"
        case patientSignatureAt = "patient_signature_at"
        case clinicianSignatureAt = "clinician_signature_at"
        case updatedAt = "updated_at"
    }
}

struct SafetyPlanResponse: Codable, Equatable {
    let plan: SafetyPlan
    let resources: [SafetyResource]
    let disclaimer: String?
}

struct SafetyPlanAcknowledgement: Equatable {
    let signedAt: Date
}

struct NotificationPreferences: Decodable, Equatable {
    let id: String?
    let dailyReminderEnabled: Bool
    let dailyReminderTime: String
    let medicationReminderEnabled: Bool
    let streakNotifications: Bool
    let appointmentReminders: Bool
    let pushToken: String?
    let updatedAt: String?

    private enum CodingKeys: String, CodingKey {
        case id
        case dailyReminderEnabled = "daily_reminder_enabled"
        case dailyReminderTime = "daily_reminder_time"
        case medicationReminderEnabled = "medication_reminder_enabled"
        case streakNotifications = "streak_notifications"
        case appointmentReminders = "appointment_reminders"
        case pushToken = "push_token"
        case updatedAt = "updated_at"
    }
}

struct NotificationPreferenceUpdate: Equatable {
    let dailyReminderEnabled: Bool?
    let dailyReminderTime: String?
    let medicationReminderEnabled: Bool?
    let streakNotifications: Bool?
    let appointmentReminders: Bool?
    let pushToken: String?
}

struct PushTokenRegistration: Decodable, Equatable {
    let pushToken: String?
    let updatedAt: String?

    private enum CodingKeys: String, CodingKey {
        case pushToken = "push_token"
        case updatedAt = "updated_at"
    }
}

private struct APIResponseDataEnvelope<Value: Decodable>: Decodable {
    let data: Value
}

private struct AuthResponseEnvelope: Decodable {
    let success: Bool?
    let data: AuthResponseData?
    let error: AuthResponseError?
}

private struct AuthResponseError: Decodable {
    let code: String?
    let message: String?
}

private struct AuthResponseData: Decodable {
    let accessToken: String?
    let refreshToken: String?
    let patientId: UUID?
    let clinicianId: UUID?
    let orgId: UUID?
    let role: String?
    let mfaRequired: Bool?
    let partialToken: String?
    let mustChangePassword: Bool?
    let user: AuthResponseUser?

    private enum CodingKeys: String, CodingKey {
        case accessToken = "access_token"
        case refreshToken = "refresh_token"
        case patientId = "patient_id"
        case clinicianId = "clinician_id"
        case orgId = "org_id"
        case role
        case mfaRequired = "mfa_required"
        case partialToken = "partial_token"
        case mustChangePassword = "must_change_password"
        case user
    }
}

private struct AuthResponseUser: Decodable {
    let id: UUID
    let email: String
    let role: String
    let orgId: UUID

    private enum CodingKeys: String, CodingKey {
        case id
        case email
        case role
        case orgId = "org_id"
    }
}

struct JournalEntryDTO: Decodable {
    let id: String
    let entryDate: String
    let wordCount: Int
    let sharedWithClinician: Bool

    enum CodingKeys: String, CodingKey {
        case id
        case entryDate = "entry_date"
        case wordCount = "word_count"
        case sharedWithClinician = "shared_with_clinician"
    }
}

private struct JournalListDTO: Decodable {
    let items: [JournalEntryDTO]
}

struct MedicationTodayDTO: Decodable {
    let id: String
    let name: String
    let dose: String
    let doseUnit: String
    let frequency: String
    let taken: Bool?

    enum CodingKeys: String, CodingKey {
        case id
        case name = "medication_name"
        case dose
        case doseUnit = "dose_unit"
        case frequency
        case taken
    }
}

protocol DailyEntryAPIProviding: Sendable {
    func todayDailyEntry() async throws -> DailyEntrySummary?
    func saveDailyEntry(_ draft: DailyEntryDraft) async throws -> DailyEntryWriteResult
    func submitDailyEntry(id: String) async throws -> DailyEntrySubmitResult
    func submitDailyEntry(id: String, clientMutationId: UUID, baseRevision: Int?) async throws -> DailyEntrySubmitResult
    func dailyEntry(on date: String) async throws -> DailyEntrySummary?
}

extension DailyEntryAPIProviding {
    func submitDailyEntry(id: String, clientMutationId: UUID, baseRevision: Int?) async throws -> DailyEntrySubmitResult {
        try await submitDailyEntry(id: id)
    }

    func dailyEntry(on date: String) async throws -> DailyEntrySummary? {
        let entry = try await todayDailyEntry()
        return entry?.entryDate == date ? entry : nil
    }
}

protocol CareAPIProviding: Sendable {
    func consentRecords() async throws -> [ConsentRecord]
    func updateConsent(type: PatientConsentType, granted: Bool) async throws
    func safetyResources() async throws -> SafetyResourcesResponse
    func mySafetyPlan() async throws -> SafetyPlanResponse?
    func signMySafetyPlan(_ plan: SafetyPlan) async throws -> SafetyPlanAcknowledgement
    func notificationPreferences() async throws -> NotificationPreferences
    func updateNotificationPreferences(_ update: NotificationPreferenceUpdate) async throws -> NotificationPreferences
    func registerPushToken(_ token: String) async throws -> PushTokenRegistration
}

actor APIClient {
    private let configuration: AppConfiguration
    private let tokenStore: TokenStore
    private var retired = false
    private var generation = UUID()
    private var refresh: Task<AuthTokens, Error>?

    deinit { liveSession.invalidateAndCancel() }

    private func changeSession() {
        generation = UUID()
        refresh?.cancel()
        refresh = nil
    }

    private func validateSession(_ expected: UUID) throws {
        try requireActiveClient()
        guard expected == generation else { throw CancellationError() }
    }
    private let liveSession = LiveTransport.makeSession()

    // A discarded screen must never resume a request under a new account.
    func retireForPrivacyLock() {
        retired = true
        changeSession()
        liveSession.invalidateAndCancel()
        clearAuthorizationHeader()
    }

    private func requireActiveClient() throws {
        if retired { throw CancellationError() }
    }

    init(
        configuration: AppConfiguration = .current,
        tokenStore: TokenStore = KeychainTokenStore()
    ) {
        self.configuration = configuration
        self.tokenStore = tokenStore
        COPEOpenAPIAPI.basePath = configuration.apiBaseURL.absoluteString
        COPEOpenAPIAPI.apiResponseQueue = DispatchQueue(label: "app.cope.openapi.response")
    }

    func restoreSession() throws -> Bool {
        try requireActiveClient()
        guard let tokens = try tokenStore.loadTokens() else {
            clearAuthorizationHeader()
            return false
        }

        applyAuthorizationHeader(accessToken: tokens.accessToken)
        return true
    }

    func login(email: String, password: String) async throws -> AuthFlowResult {
        try requireActiveClient()
        clearAuthorizationHeader()

        let request = ApiV1AuthLoginPostRequest(
            email: email.trimmingCharacters(in: .whitespacesAndNewlines),
            password: password
        )
        let data = try await performAuthRequest(
            path: "/api/v1/auth/login",
            body: request,
            acceptedStatusCodes: [200]
        )
        return try completeAuthResponse(data)
    }

    func register(_ registration: PatientRegistration) async throws -> AuthFlowResult {
        try requireActiveClient()
        clearAuthorizationHeader()

        let request = ApiV1AuthRegisterPostRequest(
            inviteToken: registration.inviteToken.trimmingCharacters(in: .whitespacesAndNewlines),
            email: registration.email.trimmingCharacters(in: .whitespacesAndNewlines),
            password: registration.password,
            firstName: registration.firstName.trimmingCharacters(in: .whitespacesAndNewlines),
            lastName: registration.lastName.trimmingCharacters(in: .whitespacesAndNewlines),
            dateOfBirth: registration.dateOfBirth.trimmingCharacters(in: .whitespacesAndNewlines),
            timezone: registration.timezone
        )
        let data = try await performAuthRequest(
            path: "/api/v1/auth/register",
            body: request,
            acceptedStatusCodes: [201]
        )
        return try completeAuthResponse(data)
    }

    func verifyMFA(code: String, partialToken: String) async throws -> AuthSession {
        try requireActiveClient()
        clearAuthorizationHeader()

        let request = ApiV1AuthMfaVerifyPostRequest(code: code.trimmingCharacters(in: .whitespacesAndNewlines))
        let data = try await performAuthRequest(
            path: "/api/v1/auth/mfa/verify",
            body: request,
            bearerToken: partialToken,
            acceptedStatusCodes: [200]
        )
        let result = try completeAuthResponse(data)

        guard case let .authenticated(session) = result else {
            throw APIClientError.invalidAuthResponse
        }

        return session
    }

    func currentPatient() async throws -> PatientProfileSummary {
        let response = try await executeAuthorized {
            try await PatientsAPI.apiV1PatientsMeGet()
        }

        return try Self.decodeData(from: response, as: PatientProfileSummary.self)
    }

    func updateTrackingProfile(bipolarPoleOptIn: Bool, defaultMode: String, baseRevision: Int) async throws -> PatientProfileSummary {
        let patch = try TrackingProfile.patch(
            bipolarPoleOptIn: bipolarPoleOptIn, defaultMode: defaultMode, baseRevision: baseRevision
        )
        let response = try await executeRevisioned {
            try await PatientsAPI.apiV1PatientsMePatch(apiV1PatientsMePatchRequest: patch)
        }
        let profile = try Self.decodeData(from: response, as: PatientProfileSummary.self)
        guard response.success, let tracking = profile.trackingProfile, tracking.revision > baseRevision else {
            throw APIClientError.invalidTrackingPreference
        }
        return profile
    }

    func updateIntake(_ update: PatientIntakeUpdate) async throws -> PatientProfileSummary {
        let request = ApiV1PatientsMeIntakePatchRequest(
            primaryConcern: update.primaryConcern,
            emergencyContactName: update.emergencyContactName,
            emergencyContactPhone: update.emergencyContactPhone,
            emergencyContactRelationship: update.emergencyContactRelationship,
            markComplete: update.markComplete
        )

        let response = try await executeAuthorized {
            try await PatientsAPI.apiV1PatientsMeIntakePatch(apiV1PatientsMeIntakePatchRequest: request)
        }

        _ = response
        return try await currentPatient()
    }

    func symptomCatalogue() async throws -> [OnboardingCatalogueItem] {
        let response = try await executeAuthorized {
            try await CataloguesAPI.apiV1CataloguesSymptomsGet()
        }

        return response.data.compactMap {
            guard let name = $0.name?.nilIfEmpty else { return nil }
            return OnboardingCatalogueItem(
                id: $0.symptomId,
                name: name,
                category: $0.category,
                isSafetySymptom: $0.isSafetySymptom,
                hasQualityRating: false
            )
        }
    }

    func triggerCatalogue() async throws -> [OnboardingCatalogueItem] {
        let response = try await executeAuthorized {
            try await CataloguesAPI.apiV1CataloguesTriggersGet()
        }

        return response.data.compactMap {
            guard let name = $0.name?.nilIfEmpty else { return nil }
            return OnboardingCatalogueItem(
                id: $0.triggerId,
                name: name,
                category: $0.category,
                isSafetySymptom: false,
                hasQualityRating: false
            )
        }
    }

    func strategyCatalogue() async throws -> [OnboardingCatalogueItem] {
        let response = try await executeAuthorized {
            try await CataloguesAPI.apiV1CataloguesStrategiesGet()
        }

        return response.data.compactMap {
            guard let name = $0.name?.nilIfEmpty else { return nil }
            return OnboardingCatalogueItem(
                id: $0.strategyId,
                name: name,
                category: $0.category,
                isSafetySymptom: false,
                hasQualityRating: $0.hasQualityRating
            )
        }
    }

    func addTrackedSymptom(id: UUID) async throws {
        let request = ApiV1PatientsMeSymptomsPostRequest(id: id)
        _ = try await executeAuthorized {
            try await PatientsAPI.apiV1PatientsMeSymptomsPost(apiV1PatientsMeSymptomsPostRequest: request)
        }
    }

    func addTrackedTrigger(id: UUID) async throws {
        let request = ApiV1PatientsMeSymptomsPostRequest(id: id)
        _ = try await executeAuthorized {
            try await PatientsAPI.apiV1PatientsMeTriggersPost(apiV1PatientsMeSymptomsPostRequest: request)
        }
    }

    func addTrackedStrategy(id: UUID) async throws {
        let request = ApiV1PatientsMeSymptomsPostRequest(id: id)
        _ = try await executeAuthorized {
            try await PatientsAPI.apiV1PatientsMeStrategiesPost(apiV1PatientsMeSymptomsPostRequest: request)
        }
    }

    func createMedication(_ medication: MedicationSetupDraft) async throws {
        let request = ApiV1MedicationsPostRequest(
            medicationName: medication.medicationName,
            dose: medication.dose,
            doseUnit: medication.doseUnit,
            frequency: medication.frequency.apiValue,
            frequencyOther: medication.frequencyOther,
            instructions: medication.instructions,
            prescribedAt: nil,
            showInApp: true
        )

        _ = try await executeAuthorized {
            try await MedicationsAPI.apiV1MedicationsPost(apiV1MedicationsPostRequest: request)
        }
    }

    // /today uses the patient profile timezone; replay always uses the
    // original local entry_date, even after midnight or a timezone change.
    func todayDailyEntry() async throws -> DailyEntrySummary? {
        try await fetchDailyEntry(date: nil)
    }

    func dailyEntry(on date: String) async throws -> DailyEntrySummary? {
        guard date.wholeMatch(of: /[0-9]{4}-[0-9]{2}-[0-9]{2}/) != nil else {
            throw APIClientError.invalidDailyEntry
        }
        return try await fetchDailyEntry(date: date)
    }

    private func fetchDailyEntry(date: String?) async throws -> DailyEntrySummary? {
        do {
            let response = try await executeAuthorized {
                if let date { return try await DailyEntriesAPI.apiV1DailyEntriesDateDateGet(date: date) }
                return try await DailyEntriesAPI.apiV1DailyEntriesTodayGet()
            }
            let entry = try Self.decodeData(from: response, as: DailyEntrySummary.self)
            guard response.success, date == nil || entry.entryDate == date else {
                throw APIClientError.unconfirmedDailyEntry
            }
            return entry
        } catch {
            if isStatus(error, 404) { return nil }
            throw error
        }
    }

    private func executeRevisioned<T>(dailyEntry: Bool = false, _ operation: () async throws -> T) async throws -> T {
        do { return try await executeAuthorized(operation) }
        catch {
            if isStatus(error, 409) { throw APIClientError.revisionConflict }
            if dailyEntry, [400, 404, 410, 413, 422].contains(where: { isStatus(error, $0) }) {
                throw APIClientError.invalidDailyEntry
            }
            throw error
        }
    }

    func saveDailyEntry(_ draft: DailyEntryDraft) async throws -> DailyEntryWriteResult {
        let request = try draft.makeRequest()
        let response = try await executeRevisioned(dailyEntry: true) {
            try await DailyEntriesAPI.apiV1DailyEntriesPost(apiV1DailyEntriesPostRequest: request)
        }
        let saved = try Self.decodeData(from: response, as: DailyEntryWriteResult.self)
        guard response.success, saved.entryDate == draft.entryDate, UUID(uuidString: saved.id) != nil,
              let revision = saved.revision, revision > 0 else {
            throw APIClientError.unconfirmedDailyEntry
        }
        return saved
    }

    static func submitRequest(clientMutationId: UUID, baseRevision: Int?) throws -> ApiV1DailyEntriesIdSubmitPatchRequest {
        if let baseRevision, baseRevision < 1 { throw APIClientError.invalidDailyEntry }
        return .init(clientMutationId: clientMutationId, baseRevision: baseRevision)
    }

    func submitDailyEntry(id: String) async throws -> DailyEntrySubmitResult {
        try await submitDailyEntry(id: id, clientMutationId: UUID(), baseRevision: nil)
    }

    func submitDailyEntry(id: String, clientMutationId: UUID, baseRevision: Int?) async throws -> DailyEntrySubmitResult {
        guard let uuid = UUID(uuidString: id) else { throw APIClientError.invalidIdentifier }
        let request = try Self.submitRequest(clientMutationId: clientMutationId, baseRevision: baseRevision)
        let response = try await executeRevisioned(dailyEntry: true) {
            try await DailyEntriesAPI.apiV1DailyEntriesIdSubmitPatch(
                id: uuid, apiV1DailyEntriesIdSubmitPatchRequest: request
            )
        }
        let submitted = try Self.decodeData(from: response, as: DailyEntrySubmitResult.self)
        guard response.success, UUID(uuidString: submitted.id) == uuid,
              let timestamp = submitted.submittedAt, !timestamp.isEmpty else {
            throw APIClientError.unconfirmedDailyEntry
        }
        return submitted
    }

    private struct PendingAssessmentListResponse: Decodable, Sendable {
        let items: [PendingAssessment]

        init(from decoder: Decoder) throws {
            if let array = try? [PendingAssessment](from: decoder) {
                self.items = array
                return
            }
            let keyed = try [String: PendingAssessment](from: decoder)
            self.items = keyed.sorted { (Int($0.key) ?? 0) < (Int($1.key) ?? 0) }.map(\.value)
        }
    }

    func pendingAssessments() async throws -> [PendingAssessment] {
        // Decode directly from the live JSON envelope so additive optional wire fields
        // (`request_id`, `requested_at`, `requested_by_display`, `clinician_note`) and both array /
        // index-keyed object shapes survive without generated OpenAPI field stripping.
        try await liveRequest(
            path: "/api/v1/assessments/pending",
            as: PendingAssessmentListResponse.self
        ).items
    }

    func journalEntries() async throws -> [JournalEntryDTO] {
        let response = try await executeAuthorized {
            try await JournalAPI.apiV1JournalGet(page: nil, limit: 50)
        }
        return try Self.decodeData(from: response, as: JournalListDTO.self).items
    }

    func medicationsToday() async throws -> [MedicationTodayDTO] {
        let response = try await executeAuthorized {
            try await MedicationsAPI.apiV1MedicationsTodayGet()
        }
        // Tolerate both a JSON array and an index-keyed object ({"0":{...}}).
        if let array = try? Self.decodeData(from: response, as: [MedicationTodayDTO].self) {
            return array
        }
        let keyed = try Self.decodeData(from: response, as: [String: MedicationTodayDTO].self)
        return keyed.sorted { (Int($0.key) ?? 0) < (Int($1.key) ?? 0) }.map(\.value)
    }

    static func assessmentRequest(
        scale: String, score: Int, itemResponses: [String: Int], notes: String?, requestID: UUID?
    ) throws -> ApiV1AssessmentsPostRequest {
        guard let apiScale = ApiV1AssessmentsPostRequest.Scale(rawValue: scale) else {
            throw APIClientError.unsupportedAssessmentScale
        }
        return ApiV1AssessmentsPostRequest(
            scale: apiScale,
            score: score,
            itemResponses: itemResponses,
            notes: notes,
            requestId: requestID
        )
    }

    func submitAssessment(
        scale: String, score: Int, itemResponses: [String: Int], notes: String?, requestID: UUID? = nil
    ) async throws -> AssessmentSubmissionResult {
        let request = try Self.assessmentRequest(
            scale: scale, score: score, itemResponses: itemResponses, notes: notes, requestID: requestID
        )
        let response = try await executeAuthorized {
            try await AssessmentsAPI.apiV1AssessmentsPost(apiV1AssessmentsPostRequest: request)
        }

        return try Self.assessmentReceipt(response, expectedScale: scale, expectedScore: score)
    }

    static func assessmentReceipt(
        _ response: ApiV1AssessmentsPost201Response, expectedScale: String, expectedScore: Int
    ) throws -> AssessmentSubmissionResult {
        // The generated client already decoded completed_at to Date. A second
        // trip through JSONEncoder turns it into a number, losing a valid 201.
        let result = response.data
        guard response.success, let id = result.id, let date = result.completedAt,
              result.scale?.rawValue == expectedScale, result.score == expectedScore else {
            throw APIClientError.serverMessage(
                "We couldn’t confirm this save. Check with your care team before sending these answers again."
            )
        }
        return AssessmentSubmissionResult(
            id: id.uuidString, scale: expectedScale, score: expectedScore,
            completedAt: date.ISO8601Format(.init(includingFractionalSeconds: true)),
            loincCode: result.loincCode, scoreVerified: result.scoreVerified,
            requestFulfilled: result.requestFulfilled
        )
    }

    func consentRecords() async throws -> [ConsentRecord] {
        let response = try await executeAuthorized {
            try await ConsentAPI.apiV1ConsentGet()
        }

        return response.data.map(ConsentRecord.init(response:))
    }

    func updateConsent(type: PatientConsentType, granted: Bool) async throws {
        guard let consentType = ApiV1ConsentPostRequest.ConsentType(rawValue: type.rawValue) else {
            throw APIClientError.unsupportedConsentType
        }

        let request = ApiV1ConsentPostRequest(consentType: consentType, granted: granted)
        _ = try await executeAuthorized {
            try await ConsentAPI.apiV1ConsentPost(apiV1ConsentPostRequest: request)
        }
    }

    func safetyResources() async throws -> SafetyResourcesResponse {
        let response = try await SafetyAPI.apiV1SafetyResourcesGet()
        return try Self.decodeData(from: response, as: SafetyResourcesResponse.self)
    }

    func mySafetyPlan() async throws -> SafetyPlanResponse? {
        do {
            let response = try await executeAuthorized {
                try await SafetyAPI.apiV1SafetyMyPlanGet()
            }
            return try Self.decodeData(from: response, as: SafetyPlanResponse.self)
        } catch {
            if isStatus(error, 404) {
                return nil
            }
            throw error
        }
    }

    func signMySafetyPlan(_ plan: SafetyPlan) async throws -> SafetyPlanAcknowledgement {
        guard let updated = plan.updatedAt else { throw LiveRequestError.invalidResponse }
        return try await submitSignature(id: plan.id, updated: updated)
    }

    private func submitSignature(id: String, updated: String) async throws -> SafetyPlanAcknowledgement {
        struct Receipt: Decodable { let signed_at: String }
        let payload = try JSONEncoder().encode(["plan_id": id, "updated_at": updated])
        let receipt = try await liveRequest(path: "/api/v1/safety/my-plan/sign", method: "POST", body: payload, as: Receipt.self)
        let fractional = ISO8601DateFormatter()
        fractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        guard let date = fractional.date(from: receipt.signed_at) ?? ISO8601DateFormatter().date(from: receipt.signed_at)
        else { throw LiveRequestError.invalidResponse }
        return SafetyPlanAcknowledgement(signedAt: date)
    }

    func notificationPreferences() async throws -> NotificationPreferences {
        let response = try await executeAuthorized {
            try await NotificationsAPI.apiV1NotificationsPrefsGet()
        }

        return try Self.decodeData(from: response, as: NotificationPreferences.self)
    }

    func updateNotificationPreferences(_ update: NotificationPreferenceUpdate) async throws -> NotificationPreferences {
        let request = ApiV1NotificationsPrefsPutRequest(
            dailyReminderEnabled: update.dailyReminderEnabled,
            dailyReminderTime: update.dailyReminderTime,
            medicationReminderEnabled: update.medicationReminderEnabled,
            streakNotifications: update.streakNotifications,
            appointmentReminders: update.appointmentReminders,
            pushToken: update.pushToken
        )

        let response = try await executeAuthorized {
            try await NotificationsAPI.apiV1NotificationsPrefsPut(apiV1NotificationsPrefsPutRequest: request)
        }

        return try Self.decodeData(from: response, as: NotificationPreferences.self)
    }

    func registerPushToken(_ token: String) async throws -> PushTokenRegistration {
        let request = ApiV1NotificationsPushTokenPostRequest(pushToken: token)
        let response = try await executeAuthorized {
            try await NotificationsAPI.apiV1NotificationsPushTokenPost(apiV1NotificationsPushTokenPostRequest: request)
        }

        return try Self.decodeData(from: response, as: PushTokenRegistration.self)
    }

    func logout() throws {
        try requireActiveClient()
        clearAuthorizationHeader()
        changeSession()
        try tokenStore.deleteTokens()
    }

    private func performAuthRequest<RequestBody: Encodable>(
        path: String,
        body: RequestBody,
        bearerToken: String? = nil,
        acceptedStatusCodes: Set<Int>
    ) async throws -> AuthResponseData {
        guard let url = URL(string: configuration.apiBaseURL.absoluteString + path) else {
            throw APIClientError.invalidURL
        }

        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")

        if let bearerToken {
            request.setValue("Bearer \(bearerToken)", forHTTPHeaderField: "Authorization")
        }

        request.httpBody = try JSONEncoder().encode(body)

        let (data, response) = try await URLSession.shared.data(for: request)
        guard let httpResponse = response as? HTTPURLResponse else {
            throw APIClientError.invalidAuthResponse
        }

        let envelope = try? JSONDecoder().decode(AuthResponseEnvelope.self, from: data)

        guard acceptedStatusCodes.contains(httpResponse.statusCode) else {
            throw APIClientError.serverMessage(
                envelope?.error?.message ?? "Authentication request failed."
            )
        }

        guard let payload = envelope?.data else {
            throw APIClientError.invalidAuthResponse
        }

        return payload
    }

    private func completeAuthResponse(_ data: AuthResponseData) throws -> AuthFlowResult {
        try requireActiveClient()
        if data.mfaRequired == true {
            guard let partialToken = data.partialToken, !partialToken.isEmpty else {
                throw APIClientError.invalidAuthResponse
            }

            return .mfaRequired(partialToken: partialToken)
        }

        guard let accessToken = data.accessToken,
              let role = data.role,
              let organizationID = data.orgId,
              let user = data.user else {
            throw APIClientError.invalidAuthResponse
        }

        changeSession()
        let tokens = AuthTokens(accessToken: accessToken, refreshToken: data.refreshToken, planSession: UUID())
        try tokenStore.saveTokens(tokens)
        applyAuthorizationHeader(accessToken: tokens.accessToken)

        return .authenticated(
            AuthSession(
                userID: user.id,
                email: user.email,
                role: role,
                organizationID: organizationID,
                patientID: data.patientId
            )
        )
    }

    func executeAuthorized<T>(_ operation: () async throws -> T) async throws -> T {
        let expected = generation
        try validateSession(expected)
        guard let tokens = try tokenStore.loadTokens() else {
            throw APIClientError.missingSession
        }

        applyAuthorizationHeader(accessToken: tokens.accessToken)

        do {
            let result = try await operation()
            try validateSession(expected)
            return result
        } catch {
            try validateSession(expected)
            guard isUnauthorized(error), let refreshToken = tokens.refreshToken else {
                throw error
            }

            let refreshed = try await sharedRefresh(tokens, refreshToken, expected)
            try validateSession(expected)
            applyAuthorizationHeader(accessToken: refreshed.accessToken)
            let result = try await operation()
            try validateSession(expected)
            return result
        }
    }

    // Home, safety and messaging can receive 401 together. Rotate credentials once.
    private func sharedRefresh(_ original: AuthTokens, _ refreshToken: String, _ expected: UUID) async throws -> AuthTokens {
        guard let latest = try tokenStore.loadTokens() else { throw APIClientError.missingSession }
        if latest.accessToken != original.accessToken { return latest }
        if let refresh { return try await refresh.value }
        let task = Task { try await refreshTokens(refreshToken: refreshToken, expected: expected) }
        refresh = task
        defer { if generation == expected { refresh = nil } }
        return try await task.value
    }

    private func refreshTokens(refreshToken: String, expected: UUID) async throws -> AuthTokens {
        try validateSession(expected)
        clearAuthorizationHeader()

        let request = ApiV1AuthRefreshPostRequest(refreshToken: refreshToken)
        let response = try await AuthAPI.apiV1AuthRefreshPost(apiV1AuthRefreshPostRequest: request)
        try validateSession(expected)
        let data = response.data
        guard let accessToken = data.accessToken else {
            throw APIClientError.invalidAuthResponse
        }
        let tokens = AuthTokens(accessToken: accessToken, refreshToken: data.refreshToken ?? refreshToken,
                                planSession: try tokenStore.loadTokens()?.planSession)

        try tokenStore.saveTokens(tokens)
        return tokens
    }

    private func applyAuthorizationHeader(accessToken: String) {
        COPEOpenAPIAPI.customHeaders["Authorization"] = "Bearer \(accessToken)"
    }

    private func clearAuthorizationHeader() {
        COPEOpenAPIAPI.customHeaders.removeValue(forKey: "Authorization")
    }

    private func isUnauthorized(_ error: Error) -> Bool {
        if case LiveRequestError.status(401) = error { return true }
        return isStatus(error, 401)
    }

    private func isStatus(_ error: Error, _ statusCode: Int) -> Bool {
        guard case let ErrorResponse.error(status, _, _, _) = error else {
            return false
        }
        return status == statusCode
    }

    static func decodeData<Response: Encodable, Value: Decodable>(from response: Response, as type: Value.Type) throws -> Value {
        let encoded = try JSONEncoder().encode(response)
        return try JSONDecoder().decode(APIResponseDataEnvelope<Value>.self, from: encoded).data
    }
}

extension APIClient: DailyEntryAPIProviding {}
extension APIClient: CareAPIProviding {}

enum APIClientError: Error, LocalizedError {
    case mfaRequired
    case missingSession
    case patientRoleRequired
    case invalidIdentifier
    case invalidDailyEntry
    case invalidTrackingPreference
    case revisionConflict
    case unconfirmedDailyEntry
    case invalidAuthResponse
    case invalidURL
    case serverMessage(String)
    case missingMedicationName
    case invalidMedicationDose
    case missingMedicationFrequencyDetail
    case unsupportedAssessmentScale
    case unsupportedConsentType

    var errorDescription: String? {
        switch self {
        case .mfaRequired:
            return "This account requires multi-factor verification before mobile sign-in can continue."
        case .missingSession:
            return "Sign in again to continue."
        case .patientRoleRequired:
            return "The iOS app currently supports patient accounts only."
        case .invalidIdentifier:
            return "The selected record is no longer valid."
        case .revisionConflict:
            return "This was updated elsewhere. Review the latest version before trying again."
        case .invalidTrackingPreference:
            return "Your tracking preferences could not be confirmed. Refresh and try again."
        case .invalidDailyEntry:
            return "Review your check-in answers and keep your note within 1,000 characters."
        case .unconfirmedDailyEntry:
            return "We could not confirm your check-in. Please retry."
        case .invalidAuthResponse:
            return "The authentication response could not be completed."
        case .invalidURL:
            return "The API URL is not valid."
        case let .serverMessage(message):
            return message
        case .missingMedicationName:
            return "Enter the medication name or turn off medication setup."
        case .invalidMedicationDose:
            return "Enter a medication dose greater than zero."
        case .missingMedicationFrequencyDetail:
            return "Enter the medication frequency details."
        case .unsupportedAssessmentScale:
            return "This assessment is not supported by the mobile contract yet."
        case .unsupportedConsentType:
            return "This consent option is not supported by the mobile contract yet."
        }
    }
}

enum LiveRequestError: Error, Equatable {
    case status(Int)
    case invalidResponse
}

private final class LiveTransport: NSObject, URLSessionTaskDelegate {
    static func makeSession() -> URLSession {
        let config = URLSessionConfiguration.ephemeral
        config.urlCache = nil
        config.httpCookieStorage = nil
        config.urlCredentialStorage = nil
        config.timeoutIntervalForRequest = 20
        config.timeoutIntervalForResource = 40
        return URLSession(configuration: config, delegate: LiveTransport(), delegateQueue: nil)
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

private struct LiveEnvelope<Value: Decodable>: Decodable {
    let success: Bool
    let data: Value
}

extension APIClient {
    // For endpoints without a generated typed response. Never send credentials
    // outside this build's configured service or include server text in errors.
    static func liveURL(_ path: String, relativeTo base: URL) throws -> URL {
        guard path.hasPrefix("/api/v1/"), let url = URL(string: path, relativeTo: base)?.absoluteURL,
              url.scheme == base.scheme, url.host == base.host, url.port == base.port,
              url.fragment == nil, url.path.hasPrefix("/api/v1/"), !url.pathComponents.contains("..")
        else { throw APIClientError.invalidURL }
        return url
    }

    static func liveValue<T: Decodable>(_ data: Data, as type: T.Type) throws -> T {
        guard let response = try? JSONDecoder().decode(LiveEnvelope<T>.self, from: data), response.success
        else { throw LiveRequestError.invalidResponse }
        return response.data
    }

    func liveRequest<T: Decodable & Sendable>(path: String, method: String = "GET", body: Data? = nil,
                                              as type: T.Type) async throws -> T {
        let url = try Self.liveURL(path, relativeTo: configuration.apiBaseURL)
        return try await executeAuthorized {
            try Task.checkCancellation()
            guard let token = try tokenStore.loadTokens()?.accessToken else { throw APIClientError.missingSession }
            var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData)
            request.httpMethod = method
            request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization")
            request.setValue("application/json", forHTTPHeaderField: "Accept")
            if let body {
                request.httpBody = body
                request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            }
            let (data, response) = try await liveSession.data(for: request)
            guard let http = response as? HTTPURLResponse else { throw LiveRequestError.invalidResponse }
            guard (200...299).contains(http.statusCode) else { throw LiveRequestError.status(http.statusCode) }
            return try Self.liveValue(data, as: type)
        }
    }
}

extension APIClient: PersonalPlanAPI {
    func planBinding() throws -> Data {
        try requireActiveClient()
        guard var tokens = try tokenStore.loadTokens(), !tokens.accessToken.isEmpty else { throw APIClientError.missingSession }
        if let existing = tokens.planSession { return Data(existing.uuidString.utf8) }
        let session = UUID()
        tokens.planSession = session
        try tokenStore.saveTokens(tokens)
        return Data(session.uuidString.utf8)
    }

    static func isNetworkOutage(_ error: Error) -> Bool {
        if case let ErrorResponse.error(_, _, _, cause) = error { return isNetworkOutage(cause) }
        guard let code = (error as? URLError)?.code else { return false }
        return [.notConnectedToInternet, .networkConnectionLost, .timedOut, .cannotConnectToHost, .cannotFindHost, .dnsLookupFailed].contains(code)
    }

    /// True for network outages OR transient 5xx server failures so a saved
    /// offline Safety Plan stays visible when the backend is unavailable.
    /// Strictly false for 401/403/404 and TLS errors.
    static func isTransientOutage(_ error: Error) -> Bool {
        if isNetworkOutage(error) { return true }
        if case let LiveRequestError.status(status) = error { return (500...599).contains(status) }
        if case let ErrorResponse.error(status, _, _, _) = error { return (500...599).contains(status) }
        return false
    }

    func fetchPlan() async throws -> SafetyPlan {
        struct Payload: Decodable { let plan: SafetyPlan }
        return try await liveRequest(path: "/api/v1/safety/my-plan", as: Payload.self).plan
    }

    func signPlan(id: String, updated: String) async throws {
        _ = try await submitSignature(id: id, updated: updated)
    }
}
