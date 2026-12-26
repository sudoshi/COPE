import Foundation
@preconcurrency import COPEOpenAPI

struct PatientAccessPage: Decodable {
    let items: [Entry]
    let page: Int
    let hasNext: Bool
    enum CodingKeys: String, CodingKey { case items, page, hasNext = "has_next" }

    struct Entry: Decodable, Identifiable {
        let id: String
        let actorDisplay: String
        let actorRole: String
        let action: String
        let surface: String
        let occurredAt: String

        enum CodingKeys: String, CodingKey {
            case id, action, surface
            case actorDisplay = "actor_display", actorRole = "actor_role", occurredAt = "occurred_at"
        }
    }

    // New audit rows can shift an offset-based page while it is being read.
    func appending(to previous: [Entry]) -> [Entry] {
        var seen = Set(previous.map(\.id))
        return previous + items.filter { seen.insert($0.id).inserted }
    }
}

struct PatientDataRequest: Decodable {
    enum Status: String, Decodable {
        case none, pending, processing, completed, cancelled, failed
    }

    let status: Status
    let requestedAt: String?
    let completedAt: String?
    let retentionNotice: String?

    enum CodingKeys: String, CodingKey {
        case status
        case requestedAt = "requested_at", completedAt = "completed_at"
        case retentionNotice = "hipaa_retention_notice"
    }

    var canRequestDeletion: Bool {
        [.none, .cancelled, .failed].contains(status)
    }

    var accepted: Bool {
        [.pending, .processing, .completed].contains(status)
    }
}

private struct PatientExportHistory: Decodable {
    let items: [PatientDataRequest]
}

enum PatientTrustError: Error { case invalidResponse }

enum PatientDataExport {
    // Never export the response envelope, headers, audit internals or unreviewed
    // fields. Keep the original JSON field names.
    static func portableData(from data: Data) throws -> Data {
        typealias Object = [String: Any]
        guard let source = try JSONSerialization.jsonObject(with: data) as? Object,
              let exported = source["exported_at"] as? String,
              let profile = source["profile"] as? Object,
              let entries = source["daily_entries"] as? [Object],
              let medications = source["medications"] as? [Object],
              let consents = source["consents"] as? [Object] else {
            throw PatientTrustError.invalidResponse
        }

        func allow(_ row: Object, _ keys: Set<String>) -> Object {
            row.filter { key, value in
                keys.contains(key) && (value is NSString || value is NSNumber || value is NSNull || value is [String])
            }
        }

        var personal = allow(profile, ["first_name", "last_name", "preferred_name", "email", "date_of_birth", "timezone"])
        if let tracking = profile["tracking_profile"] as? Object {
            personal["tracking_profile"] = allow(tracking, [
                "bipolar_pole_enabled", "bipolar_pole_source", "bipolar_pole_opt_in",
                "check_in_mode_default", "am_pm_split_enabled", "reminders_paused_until", "revision"
            ])
        }
        var result: Object = [
            "exported_at": exported, "profile": personal,
            "daily_entries": entries.map {
                allow($0, ["id", "entry_date", "check_in_mode", "mood", "anxiety_score", "mania_score",
                           "energy_score", "anhedonia_score", "notes", "core_complete", "submitted_at", "revision"])
            },
            "medications": medications.map {
                allow($0, ["id", "name", "medication_name", "dose", "dose_unit", "frequency", "is_active", "discontinued_at", "created_at"])
            },
            "consents": consents.map { allow($0, ["consent_type", "granted", "recorded_at", "granted_at", "expires_at", "revoked_at"]) },
            "safety_plan": NSNull()
        ]
        if let plan = source["safety_plan"] as? Object {
            var safePlan = allow(plan, ["id", "version", "warning_signs", "coping_strategies",
                "internal_coping_strategies", "reasons_for_living", "signed_at", "patient_signature_at",
                "clinician_signature_at", "updated_at", "professional_contact_name", "professional_contact_phone",
                "professional_contact_agency", "means_restriction_notes"])
            for key in ["support_contacts", "social_distractions"] {
                if let people = plan[key] as? [Object] {
                    safePlan[key] = people.map { allow($0, ["name", "phone", "relationship", "location", "note"]) }
                }
            }
            result["safety_plan"] = safePlan
        }
        return try JSONSerialization.data(withJSONObject: result, options: [.prettyPrinted, .sortedKeys])
    }
}

extension APIClient {
    private func trustResult<T: Decodable>(_ response: ApiV1PatientsMeGet200Response, as type: T.Type) throws -> T {
        guard response.success else { throw PatientTrustError.invalidResponse }
        return try Self.decodeData(from: response, as: type)
    }

    func accessLog(page: Int) async throws -> PatientAccessPage {
        let response = try await executeAuthorized {
            try await PatientsAPI.apiV1PatientsMeAccessLogGet(page: page, limit: 20)
        }
        let result = try trustResult(response, as: PatientAccessPage.self)
        guard result.page == page else { throw PatientTrustError.invalidResponse }
        return result
    }

    func latestExport() async throws -> PatientDataRequest? {
        let response = try await executeAuthorized {
            try await PatientsAPI.apiV1PatientsMeExportGet(page: 1, limit: 1)
        }
        return try trustResult(response, as: PatientExportHistory.self).items.first
    }

    func createPatientExport() async throws -> Data {
        let response = try await executeAuthorized { try await PatientsAPI.apiV1PatientsMeExportPost() }
        guard response.success else { throw PatientTrustError.invalidResponse }
        return try PatientDataExport.portableData(from: JSONEncoder().encode(response.data))
    }

    func deletionStatus() async throws -> PatientDataRequest {
        let response = try await executeAuthorized { try await PatientsAPI.apiV1PatientsMeDeleteRequestGet() }
        return try trustResult(response, as: PatientDataRequest.self)
    }

    func requestPatientDeletion() async throws -> PatientDataRequest {
        let response = try await executeAuthorized {
            try await PatientsAPI.apiV1PatientsMeDeleteRequestPost(apiV1PatientsMeDeleteRequestPostRequest: .init())
        }
        let result = try trustResult(response, as: PatientDataRequest.self)
        guard result.accepted else { throw PatientTrustError.invalidResponse }
        return result
    }
}
