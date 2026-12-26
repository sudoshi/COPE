import Foundation
import XCTest
@testable import COPE

final class EntryMappingTests: XCTestCase {
    private func draft(
        sleep: Double? = nil,
        anxiety: Int? = nil,
        safety: Int? = nil,
        notes: String? = nil
    ) -> DailyEntryDraft {
        DailyEntryDraft(
            entryDate: "2026-12-25", moodScore: 7, sleepHours: sleep, anxietyScore: anxiety,
            stressScore: nil, suicidalIdeation: safety, notes: notes
        )
    }

    func testWirePayloadPreservesExplicitZeroAndUnicode() throws {
        let entry = draft(sleep: 0, anxiety: 1, safety: 0, notes: "Test 🌙")
        let data = try JSONEncoder().encode(entry.makeRequest())
        let fields = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        XCTAssertEqual(fields as NSDictionary, [
            "entry_date": "2026-12-25", "mood_score": 7, "sleep_hours": 0,
            "anxiety_score": 1, "suicidal_ideation": 0, "notes": "Test 🌙"
        ] as NSDictionary)
        XCTAssertEqual(try JSONDecoder().decode(DailyEntryDraft.self, from: data), entry)
    }

    func testSkippedResponsesAreAbsent() throws {
        let data = try JSONEncoder().encode(draft().makeRequest())
        let fields = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        XCTAssertEqual(Set(fields.keys), ["entry_date", "mood_score"])
    }

    func testDraftValidationMatchesPersistedPrecisionAndServerLimits() throws {
        let note = String(repeating: "🌙", count: 500)
        XCTAssertNoThrow(try draft(sleep: 7.75, anxiety: 10, safety: 3, notes: note).makeRequest())
        XCTAssertThrowsError(try draft(notes: note + "x").makeRequest())
        XCTAssertThrowsError(try draft(anxiety: 0).makeRequest())
        XCTAssertThrowsError(try draft(safety: 4).makeRequest())
        XCTAssertThrowsError(try draft(sleep: 7.9).makeRequest())
    }

    func testHeavyDayIsScorelessAndUsesStableMutationID() throws {
        let id = UUID()
        let entry = DailyEntryDraft(
            entryDate: "2026-12-25", moodScore: nil, sleepHours: nil, anxietyScore: nil,
            stressScore: nil, suicidalIdeation: nil, notes: nil, checkInMode: "heavy_day",
            clientMutationId: id
        )
        let json = try JSONEncoder().encode(entry.makeRequest())
        let fields = try XCTUnwrap(JSONSerialization.jsonObject(with: json) as? [String: Any])
        XCTAssertEqual(fields as NSDictionary, [
            "entry_date": "2026-12-25", "check_in_mode": "heavy_day",
            "client_mutation_id": id.uuidString
        ] as NSDictionary)
        XCTAssertEqual(try JSONDecoder().decode(DailyEntryDraft.self, from: json), entry)
    }

    func testQuickModeOmitsUnaskedFieldsAndRetainsIndependentPole() throws {
        var quick = draft(sleep: 6.25, anxiety: 3)
        quick.checkInMode = "quick"
        quick.maniaScore = 9
        let data = try JSONEncoder().encode(quick.makeRequest())
        let fields = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        XCTAssertEqual(fields as NSDictionary, [
            "entry_date": "2026-12-25", "check_in_mode": "quick", "mood_score": 7,
            "sleep_hours": 6.25, "anxiety_score": 3, "mania_score": 9
        ] as NSDictionary)
    }

    func testFullDraftRoundTripsBeforeGeneratingReplayRequest() throws {
        var full = draft(sleep: 5.75, anxiety: 4, safety: 1, notes: "Test 🌷")
        let trigger = UUID()
        let mutation = UUID()
        full.checkInMode = "full"
        full.clientMutationId = mutation
        full.baseRevision = 2
        full.sleepQuality = 5
        full.sleepLatencyMinutes = 0
        full.energyScore = 8
        full.anhedoniaScore = 2
        full.maniaScore = 6
        full.racingThoughts = false
        full.decreasedSleepNeed = true
        full.feelingCodes = ["on_edge"]
        full.bodyRegionCodes = ["arms"]
        full.bodyAllOver = false
        full.triggerSeverities = [trigger.uuidString: 3]
        let stored = try JSONEncoder().encode(full)
        let restored = try JSONDecoder().decode(DailyEntryDraft.self, from: stored)
        XCTAssertEqual(restored, full)
        let json = try JSONEncoder().encode(restored.makeRequest())
        let fields = try XCTUnwrap(JSONSerialization.jsonObject(with: json) as? [String: Any])
        let expected: [String: Any] = [
            "entry_date": "2026-12-25", "check_in_mode": "full", "mood_score": 7,
            "client_mutation_id": mutation.uuidString, "base_revision": 2,
            "sleep_hours": 5.75, "sleep_quality": 5, "sleep_latency_minutes": 0,
            "anxiety_score": 4, "energy_score": 8, "anhedonia_score": 2, "mania_score": 6,
            "racing_thoughts": false, "decreased_sleep_need": true, "suicidal_ideation": 1,
            "feeling_codes": ["on_edge"], "body_region_codes": ["arms"], "body_all_over": false,
            "triggers": [["trigger_id": trigger.uuidString, "severity": 3]], "notes": "Test 🌷"
        ]
        XCTAssertEqual(fields as NSDictionary, expected as NSDictionary)
    }

    func testOmissionAndExplicitClearingAreDistinct() throws {
        var entry = draft()
        entry.checkInMode = "full"
        let untouched = try entry.makeRequest()
        XCTAssertNil(untouched.feelingCodes)
        XCTAssertNil(untouched.triggers)
        entry.feelingCodes = []
        entry.triggerSeverities = [:]
        let cleared = try entry.makeRequest()
        XCTAssertEqual(cleared.feelingCodes, [])
        XCTAssertEqual(cleared.triggers?.count, 0)
    }

    func testRevisionZeroIsCreateOnlyAndNeverValidForSubmit() throws {
        let id = UUID()
        var quick = draft(sleep: 6.5, anxiety: 2)
        quick.checkInMode = "quick"
        quick.clientMutationId = id
        quick.baseRevision = 0
        XCTAssertEqual(try quick.makeRequest().baseRevision, 0)
        quick.baseRevision = -1
        XCTAssertThrowsError(try quick.makeRequest())
        XCTAssertThrowsError(try APIClient.submitRequest(clientMutationId: id, baseRevision: 0))
        let submit = try APIClient.submitRequest(clientMutationId: id, baseRevision: 1)
        XCTAssertEqual(submit.clientMutationId, id)
        XCTAssertEqual(submit.baseRevision, 1)
        XCTAssertThrowsError(try TrackingProfile.patch(bipolarPoleOptIn: true, defaultMode: "quick", baseRevision: 0))
    }

    func testInvalidNewScalesAndCodesAreNotSilentlyCoerced() {
        var entry = draft()
        entry.checkInMode = "full"
        entry.maniaScore = 0
        XCTAssertThrowsError(try entry.makeRequest())
        entry.maniaScore = 2
        entry.sleepLatencyMinutes = 721
        XCTAssertThrowsError(try entry.makeRequest())
        entry.sleepLatencyMinutes = 720
        entry.sleepQuality = 6
        XCTAssertThrowsError(try entry.makeRequest())
        entry.sleepQuality = 4
        entry.feelingCodes = ["On edge"]
        XCTAssertThrowsError(try entry.makeRequest())
        entry.feelingCodes = ["on_edge"]
        entry.triggerSeverities = ["Not a UUID": 4]
        XCTAssertThrowsError(try entry.makeRequest())
        entry.triggerSeverities = [UUID().uuidString: 0]
        XCTAssertThrowsError(try entry.makeRequest())
        entry.triggerSeverities = nil
        XCTAssertNoThrow(try entry.makeRequest())
    }

    func testProfileUsesEffectiveServerFlagAndOnlyPatchesPreferences() throws {
        let data = Data("""
        {
          "id":"demo","first_name":"A","last_name":"B","status":"active","risk_level":"low",
          "tracking_streak":0,"longest_streak":1,"timezone":"America/New_York",
          "onboarding_complete":true,"role":"patient",
          "tracking_profile":{"bipolar_pole_enabled":true,"bipolar_pole_source":"care_plan",
            "bipolar_pole_opt_in":false,"check_in_mode_default":"quick","am_pm_split_enabled":true,
            "reminders_paused_until":null,"revision":7}
        }
        """.utf8)
        let patient = try JSONDecoder().decode(PatientProfileSummary.self, from: data)
        let profile = try XCTUnwrap(patient.trackingProfile)
        XCTAssertTrue(profile.bipolarPoleEnabled)
        XCTAssertFalse(profile.bipolarPoleOptIn)
        XCTAssertEqual(profile.bipolarPoleSource, "care_plan")
        XCTAssertEqual(profile.checkInModeDefault, "quick")
        XCTAssertTrue(profile.amPmSplitEnabled)
        XCTAssertNil(profile.remindersPausedUntil)
        let request = try TrackingProfile.patch(
            bipolarPoleOptIn: false, defaultMode: "full", baseRevision: profile.revision
        )
        let fields = try JSONSerialization.jsonObject(with: JSONEncoder().encode(request)) as? NSDictionary
        XCTAssertEqual(fields, [
            "tracking_profile": ["bipolar_pole_opt_in": false, "check_in_mode_default": "full", "base_revision": 7]
        ] as NSDictionary)
        XCTAssertThrowsError(try TrackingProfile.patch(bipolarPoleOptIn: false, defaultMode: "heavy_day", baseRevision: 7))
    }

    func testCanonicalHeavyDayResponseAndAcknowledgementsKeepRevision() throws {
        let data = Data(#"{"id":"demo","entry_date":"2026-12-25","check_in_mode":"heavy_day","revision":2,"mood":null,"submitted_at":"2026-12-26T01:10:00Z"}"#.utf8)
        let summary = try JSONDecoder().decode(DailyEntrySummary.self, from: data)
        XCTAssertEqual(summary.checkInMode, "heavy_day")
        XCTAssertEqual(summary.revision, 2)
        XCTAssertTrue(summary.isSubmitted)
        XCTAssertNil(summary.mood)
        XCTAssertEqual(try JSONDecoder().decode(DailyEntryWriteResult.self, from: data).revision, 2)
        XCTAssertEqual(try JSONDecoder().decode(DailyEntrySubmitResult.self, from: data).revision, 2)
    }

    func testLegacyDateDetailDecodesAsDailySummary() throws {
        let data = Data(#"{"id":"demo","entry_date":"2026-12-25","mood":9,"submitted_at":"2026-12-26T01:10:00Z","sleep_hours":7,"triggers":[]}"#.utf8)
        let summary = try JSONDecoder().decode(DailyEntrySummary.self, from: data)
        XCTAssertEqual(summary.entryDate, "2026-12-25")
        XCTAssertEqual(summary.mood, 9)
        XCTAssertTrue(summary.isSubmitted)
    }
}
