import XCTest
@testable import COPE

final class PatientTrustTests: XCTestCase {
    func testAccessLogOverlappingPagesKeepNewestOrder() throws {
        func page(_ number: Int, _ ids: [String]) throws -> PatientAccessPage {
            let data = try JSONSerialization.data(withJSONObject: [
                "page": number, "has_next": number == 1,
                "items": ids.map { id in
                    ["id": id, "actor_role": "clinician", "actor_display": "Test Clinician",
                     "surface": "Check-ins", "action": "read", "occurred_at": "2026-12-25T00:00:00Z"]
                }
            ])
            return try JSONDecoder().decode(PatientAccessPage.self, from: data)
        }
        let first = try page(1, ["a", "b"])
        let second = try page(2, ["b", "c"])
        XCTAssertTrue(first.hasNext)
        XCTAssertFalse(second.hasNext)
        XCTAssertEqual(second.appending(to: first.items).map(\.id), ["a", "b", "c"])
        XCTAssertEqual(first.items.first?.actorDisplay, "Test Clinician")
    }

    func testDeletionOnlyResubmittableAfterInactiveState() throws {
        for status in ["none", "pending", "processing", "completed", "cancelled", "failed"] {
            let data = try JSONSerialization.data(withJSONObject: ["status": status, "hipaa_retention_notice": "Notice"])
            let value = try JSONDecoder().decode(PatientDataRequest.self, from: data)
            XCTAssertEqual(value.retentionNotice, "Notice")
            XCTAssertEqual(value.canRequestDeletion, ["none", "cancelled", "failed"].contains(status))
            XCTAssertEqual(value.accepted, ["pending", "processing", "completed"].contains(status))
        }
        XCTAssertThrowsError(try JSONDecoder().decode(PatientDataRequest.self, from: Data(#"{"status":"unexpected"}"#.utf8)))
    }

    func testExportPreservesPatientFieldsAndExcludesUnreviewedData() throws {
        let raw = Data("""
        {
          "request":{"internal":"excluded"},
          "exported_at":"2026-12-26T00:00:00Z",
          "profile":{"first_name":"Test","access_token":"excluded","tracking_profile":{"revision":2,"secret":"excluded"}},
          "daily_entries":[{"mood":3,"notes":"Example","internal_audit":"excluded"}],
          "medications":[{"name":"Example","dose":{"secret":"excluded"}}],
          "consents":[{"consent_type":"ai_insights","granted":false}],
          "safety_plan":{"warning_signs":["Example"],"private_metadata":"excluded","support_contacts":[{"name":"Sam","key":"excluded"}]}
        }
        """.utf8)
        let result = try PatientDataExport.portableData(from: raw)
        XCTAssertFalse(String(decoding: result, as: UTF8.self).contains("excluded"))
        let json = try XCTUnwrap(JSONSerialization.jsonObject(with: result) as? [String: Any])
        XCTAssertEqual((json["profile"] as? [String: Any])?["first_name"] as? String, "Test")
        XCTAssertEqual((json["daily_entries"] as? [[String: Any]])?.first?["mood"] as? Int, 3)
        XCTAssertEqual((json["consents"] as? [[String: Any]])?.first?["granted"] as? Bool, false)
        let plan = try XCTUnwrap(json["safety_plan"] as? [String: Any])
        XCTAssertEqual((plan["support_contacts"] as? [[String: String]])?.first?["name"], "Sam")
        XCTAssertEqual((json["safety_plan"] as? [String: Any])?["warning_signs"] as? [String], ["Example"])
    }

    func testMissingExportPayloadDoesNotProduceEmptyFile() {
        XCTAssertThrowsError(try PatientDataExport.portableData(from: Data(#"{"status":"pending"}"#.utf8)))
    }
}
