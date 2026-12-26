import XCTest
@testable import COPE

private struct MedicationFixture: PatientMedicationAPI {
    var rows: [PatientMedication]
    var failLoad = false
    var failSave = false

    func patientMedicationList() async throws -> [PatientMedication] {
        if failLoad { throw URLError(.notConnectedToInternet) }
        return rows
    }

    func logMedication(_ id: UUID, log: PatientMedicationLog) async throws -> PatientMedicationLog.Receipt {
        guard !failSave, rows.contains(where: { $0.id == id }) else { throw URLError(.timedOut) }
        return .init(id: UUID(), entry_date: log.entry_date, taken: log.taken, taken_at: log.taken_at, notes: log.notes)
    }
}

@MainActor
final class PatientMedicationTests: XCTestCase {
    private func medication(dose: String = "5.5") throws -> PatientMedication {
        let json = """
        {"id":"\(UUID().uuidString)","medication_name":"Fixture","dose":\(dose),"dose_unit":"mg",
         "frequency":"twice_daily","taken":null,"log_notes":null}
        """
        return try JSONDecoder().decode(PatientMedication.self, from: Data(json.utf8))
    }

    func testDoseShapesAndPatientLocalDate() async throws {
        XCTAssertEqual(try medication().details, "5.5 mg · twice daily")
        XCTAssertEqual(try medication(dose: #""5.5""#).details, "5.5 mg · twice daily")
        XCTAssertEqual(try medication(dose: "null").details, "twice daily")
        let afterMidnightUTC = try XCTUnwrap(ISO8601DateFormatter().date(from: "2026-03-09T03:30:00Z"))
        XCTAssertEqual(try PatientMedicationLog.day(afterMidnightUTC, timezone: "America/New_York"), "2026-03-08")
        XCTAssertThrowsError(try PatientMedicationLog.day(afterMidnightUTC, timezone: "invalid"))
    }

    func testTakenThenSkippedCanClearNote() async throws {
        let row = try medication()
        let store = PatientMedicationStore(api: MedicationFixture(rows: [row]), timezone: "UTC")
        await store.load()
        XCTAssertEqual(store.items?.first?.status, "No entry yet")
        store.notes[row.id] = " Test note "
        await store.save(row, taken: true)
        let taken = try XCTUnwrap(store.items?.first)
        XCTAssertEqual(taken.status, "Taken today")
        XCTAssertEqual(taken.log_notes, "Test note")
        XCTAssertNil(taken.taken_at)
        store.notes[row.id] = ""
        await store.save(taken, taken: false)
        XCTAssertEqual(store.items?.first?.status, "Skipped today")
        XCTAssertNil(store.items?.first?.log_notes)
        XCTAssertNil(store.error)
    }

    func testNoFalseConfirmationAfterLostResponse() async throws {
        let row = try medication()
        let store = PatientMedicationStore(api: MedicationFixture(rows: [row], failSave: true), timezone: "UTC")
        await store.load()
        store.notes[row.id] = "unsent"
        await store.save(row, taken: false)
        XCTAssertNil(store.items?.first?.taken)
        XCTAssertEqual(store.notes[row.id], "unsent")
        XCTAssertNotNil(store.error)
        XCTAssertFalse(store.busy)
    }

    func testEmptyIsDifferentFromUnavailable() async throws {
        let empty = PatientMedicationStore(api: MedicationFixture(rows: []), timezone: "UTC")
        await empty.load()
        XCTAssertEqual(empty.items?.count, 0)
        XCTAssertNil(empty.error)
        let offline = PatientMedicationStore(api: MedicationFixture(rows: [], failLoad: true), timezone: "UTC")
        await offline.load()
        XCTAssertNil(offline.items)
        XCTAssertNotNil(offline.error)
    }

    func testTimestampAndReceiptValidation() async throws {
        var row = try medication()
        row.taken = true
        row.taken_at = "2026-12-26T12:00:00Z"
        let day = "2026-12-26"
        let edit = try PatientMedicationLog(medication: row, day: day, taken: true, note: "example")
        XCTAssertEqual(edit.taken_at, row.taken_at)
        let skipped = try PatientMedicationLog(medication: row, day: day, taken: false, note: "")
        XCTAssertNil(skipped.taken_at)
        let wrongDay = PatientMedicationLog.Receipt(id: UUID(), entry_date: "2026-12-25", taken: false, taken_at: nil, notes: nil)
        XCTAssertThrowsError(try skipped.applying(wrongDay, to: row))
        XCTAssertThrowsError(try PatientMedicationLog(medication: row, day: day, taken: false, note: String(repeating: "a", count: 501)))
    }
}
