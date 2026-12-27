import XCTest
import PDFKit
@testable import COPE

private actor VisitFixture: VisitAPI {
    var revision = 0
    var attempts = 0
    func visitStory() throws -> PatientVisit {
        try JSONDecoder().decode(PatientVisit.self, from: Data("""
        {
          "summary": {"window_days":14,"days_present":0,"heavy_day_count":0,"sleep_drop_nights":0,
                      "notable_shifts":[],"latest_assessments":[]},
          "agenda":{"items":[{"id":"auto","text":"ExcludedTopic","included":false,"source":"auto"}],
                    "shared_with_care_team":false,"revision":\(revision)}
        }
        """.utf8))
    }
    func saveVisit(_ agenda: PatientVisit.Agenda) throws -> PatientVisit.Agenda {
        attempts += 1
        if attempts == 1 { revision = 1; throw LiveRequestError.status(409) }
        guard agenda.revision == revision else { throw LiveRequestError.invalidResponse }
        revision += 1
        return .init(items: agenda.items, shared_with_care_team: agenda.shared_with_care_team, revision: revision)
    }
}

@MainActor
final class PatientPreVisitTests: XCTestCase {
    func testFirstSaveUsesRevisionZeroAndPrivateDefault() async throws {
        var visit = try await VisitFixture().visitStory()
        XCTAssertFalse(visit.summary.lines.joined().contains("Average"))
        visit.agenda.add("  My question  ")
        XCTAssertEqual(visit.agenda.included, ["My question"])
        let body = try JSONSerialization.jsonObject(with: visit.agenda.payload()) as? [String: Any]
        XCTAssertEqual(body?["base_revision"] as? Int, 0)
        XCTAssertEqual(body?["shared_with_care_team"] as? Bool, false)
    }

    func testRefreshOnConflictKeepsDraftAndDoesNotReshare() async throws {
        let api = VisitFixture()
        let store = VisitStore(api: api)
        await store.refresh()
        store.visit?.agenda.add("Question")
        store.visit?.agenda.shared_with_care_team = true
        await store.save()
        XCTAssertEqual(store.saved?.revision, 1)
        XCTAssertEqual(store.visit?.agenda.shared_with_care_team, false)
        XCTAssertEqual(store.previous?.included, ["Question"])
        let attempts = await api.attempts
        XCTAssertEqual(attempts, 1)
        store.visit?.agenda.add("Edited question")
        await store.save()
        XCTAssertEqual(store.saved?.revision, 2)
        XCTAssertNil(store.previous)
    }

    func testPDFPaginatesAndOmitsExcludedTopics() async throws {
        var visit = try await VisitFixture().visitStory()
        visit.agenda.add("  ")
        visit.agenda.add(String(repeating: "🟢", count: 121))
        XCTAssertEqual(visit.agenda.items.count, 1)
        for _ in 0..<18 { visit.agenda.add(String(repeating: "Question ", count: 25)) }
        visit.agenda.add("LastTopic")
        visit.agenda.add("TooMany")
        XCTAssertEqual(visit.agenda.items.count, 20)
        let pdf = try VisitPDF(visit)
        let document = try XCTUnwrap(PDFDocument(data: pdf.data))
        XCTAssertGreaterThan(document.pageCount, 1)
        let text = try XCTUnwrap(document.string)
        XCTAssertFalse(text.contains("ExcludedTopic"))
        XCTAssertFalse(text.contains("TooMany"))
        XCTAssertTrue(text.contains("LastTopic"))
    }

    func testSummaryAndPDFUseHumanFriendlySurveyNamesWithoutAcronyms() throws {
        let visit = try JSONDecoder().decode(PatientVisit.self, from: Data("""
        {
          "summary": {
            "window_days": 14,
            "days_present": 5,
            "heavy_day_count": 1,
            "sleep_drop_nights": 0,
            "notable_shifts": [],
            "latest_assessments": [
              {"scale": "PHQ-9", "total_score": 11, "completed_at": "2026-12-20T10:00:00Z"},
              {"scale": "gad-7", "total_score": 8, "completed_at": "2026-12-21T10:00:00Z"},
              {"scale": "WHODAS", "total_score": 14, "completed_at": null}
            ]
          },
          "agenda": {
            "items": [{"id": "q1", "text": "Sleep schedule", "included": true, "source": "patient"}],
            "shared_with_care_team": true,
            "revision": 2
          }
        }
        """.utf8))

        let joined = visit.summary.lines.joined(separator: "\n")
        XCTAssertTrue(joined.contains("Latest Mood check-in (2026-12-20): 11"), joined)
        XCTAssertTrue(joined.contains("Latest Anxiety check-in (2026-12-21): 8"), joined)
        XCTAssertTrue(joined.contains("Latest Daily life check-in: 14"), joined)
        for code in ["PHQ-9", "GAD-7", "WHODAS"] {
            XCTAssertFalse(joined.uppercased().contains(code), "Summary leaked \(code)")
        }

        let pdf = try VisitPDF(visit)
        let pdfText = try XCTUnwrap(PDFDocument(data: pdf.data)?.string)
        XCTAssertTrue(pdfText.contains("Latest Mood check-in (2026-12-20): 11"))
        for code in ["PHQ-9", "GAD-7", "WHODAS"] {
            XCTAssertFalse(pdfText.uppercased().contains(code), "PDF leaked \(code)")
        }
    }

    func testAgendaReviewCueGatesOnSharedUnmodifiedConfirmedStateAndNeverInventsNames() async throws {
        final class ConfigurableVisitAPI: VisitAPI, @unchecked Sendable {
            var storyJSON: String
            var saveResult: Result<PatientVisit.Agenda, Error>

            init(storyJSON: String, saveResult: Result<PatientVisit.Agenda, Error>) {
                self.storyJSON = storyJSON
                self.saveResult = saveResult
            }

            func visitStory() async throws -> PatientVisit {
                try JSONDecoder().decode(PatientVisit.self, from: Data(storyJSON.utf8))
            }

            func saveVisit(_ agenda: PatientVisit.Agenda) async throws -> PatientVisit.Agenda {
                try saveResult.get()
            }
        }

        func makeStoryJSON(
            shared: Bool = true,
            revision: Int = 3,
            acknowledgedAt: String? = "2026-12-27T10:15:00Z",
            acknowledgedBy: String? = "Dr. Maya Alvarez"
        ) -> String {
            let ackAtField = acknowledgedAt.map { "\"\($0)\"" } ?? "null"
            let ackByField = acknowledgedBy.map { "\"\($0)\"" } ?? "null"
            return """
            {
              "summary": {"window_days":14,"days_present":4,"heavy_day_count":0,"sleep_drop_nights":0,"notable_shifts":[],"latest_assessments":[]},
              "agenda": {
                "items": [{"id":"t1","text":"Morning energy","included":true,"source":"patient"}],
                "shared_with_care_team": \(shared),
                "revision": \(revision),
                "acknowledged_at": \(ackAtField),
                "acknowledged_by_display": \(ackByField)
              }
            }
            """
        }

        let api = ConfigurableVisitAPI(
            storyJSON: makeStoryJSON(),
            saveResult: .failure(LiveRequestError.status(503))
        )
        let store = VisitStore(api: api)
        await store.refresh()

        // 1. Currently-shared, unmodified, acknowledged agenda shows named review cue
        let initialCue = try XCTUnwrap(store.reviewCue())
        XCTAssertEqual(initialCue.title, "Reviewed by Dr. Maya Alvarez")
        XCTAssertEqual(initialCue.reviewerName, "Dr. Maya Alvarez")

        // 2. Typing in draft question field clears cue immediately
        XCTAssertNil(store.reviewCue(draftQuestion: "What about evening dose?"))
        XCTAssertNotNil(store.reviewCue(draftQuestion: ""))

        // 3. Local edit to topic text, inclusion, or sharing clears cue immediately
        store.visit?.agenda.items[0].text = "Edited topic"
        XCTAssertNil(store.reviewCue())
        store.visit?.agenda.items[0].text = "Morning energy"
        XCTAssertNotNil(store.reviewCue())

        store.visit?.agenda.items[0].included = false
        XCTAssertNil(store.reviewCue())
        store.visit?.agenda.items[0].included = true
        XCTAssertNotNil(store.reviewCue())

        store.visit?.agenda.shared_with_care_team = false
        XCTAssertNil(store.reviewCue())
        store.visit?.agenda.shared_with_care_team = true
        XCTAssertNotNil(store.reviewCue())

        // 4. Unconfirmed save clears cue even when items match saved state
        await store.save()
        XCTAssertTrue(store.saveUnconfirmed)
        XCTAssertNil(store.reviewCue())

        // 5. Missing/blank clinician name uses care-team fallback without inventing a name
        api.storyJSON = makeStoryJSON(acknowledgedBy: "   ")
        await store.refresh()
        let unnamedCue = try XCTUnwrap(store.reviewCue())
        XCTAssertEqual(unnamedCue.title, "Reviewed by your care team")
        XCTAssertNil(unnamedCue.reviewerName)

        // 6. Confirmed save (revision change) clears cue even if response echoed old acknowledged_at
        api.saveResult = .success(
            PatientVisit.Agenda(
                items: store.visit?.agenda.items ?? [],
                shared_with_care_team: true,
                revision: 4,
                acknowledged_at: "2026-12-27T10:15:00Z",
                acknowledged_by_display: "Dr. Maya Alvarez"
            )
        )
        await store.save()
        XCTAssertFalse(store.saveUnconfirmed)
        XCTAssertEqual(store.saved?.revision, 4)
        XCTAssertNil(store.reviewCue())

        // 7. Private or invalid timestamp never shows review cue
        api.storyJSON = makeStoryJSON(shared: false)
        await store.refresh()
        XCTAssertNil(store.reviewCue())

        api.storyJSON = makeStoryJSON(shared: true, acknowledgedAt: "not-a-date")
        await store.refresh()
        XCTAssertNil(store.reviewCue())
    }
}
