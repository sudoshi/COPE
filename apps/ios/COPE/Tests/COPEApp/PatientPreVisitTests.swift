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
}
