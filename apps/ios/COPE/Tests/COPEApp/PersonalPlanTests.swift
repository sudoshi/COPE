import XCTest
@testable import COPE

private actor PlanServer: PersonalPlanAPI {
    var revision = "one"
    var signatures = 0
    var offline = false
    func change() { revision = "two" }
    func disconnect() { offline = true }
    func planBinding() -> Data { Data([8]) }
    func fetchPlan() throws -> SafetyPlan {
        if offline { throw URLError(.notConnectedToInternet) }
        return SafetyPlan(id: "test", warningSigns: ["sensitive detail"], internalCopingStrategies: [],
                          supportContacts: [], socialDistractions: [], crisisLinePhone: nil, crisisLineName: nil,
                          erAddress: nil, emergencySteps: nil, reasonsForLiving: [],
                          patientSignatureAt: signatures > 0 ? "signed" : nil, clinicianSignatureAt: nil, updatedAt: revision)
    }
    func signPlan(id: String, updated: String) { signatures += 1 }
}

@MainActor
final class PersonalPlanTests: XCTestCase {
    private func cache() -> DailyEntryDraftStore {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let key = LocalEncryptionKeyStore(service: UUID().uuidString, account: "plan-test")
        addTeardownBlock {
            try? FileManager.default.removeItem(at: root)
            try? key.deleteKey()
        }
        return DailyEntryDraftStore(secureStore: EncryptedLocalFileStore(keyStore: key), baseDirectory: root)
    }

    func testOfflinePlanIsolationAndEncryption() async throws {
        let api = PlanServer(), account = UUID(), disk = cache()
        let store = PersonalPlanStore(api: api, account: account, disk: disk)
        await store.load()
        let file = try await disk.storageDirectory().appendingPathComponent("active-plan")
        XCTAssertNil(try Data(contentsOf: file).range(of: Data("sensitive detail".utf8)))
        await api.disconnect()
        let offline = PersonalPlanStore(api: api, account: account, disk: disk)
        await offline.load()
        XCTAssertFalse(offline.current)
        let plan = try XCTUnwrap(offline.copy?.plan)
        await offline.load(signing: plan)
        let count = await api.signatures
        XCTAssertEqual(count, 0)
        let other = try await disk.planCopy(binding: Data([8]), account: UUID())
        let rotated = try await disk.planCopy(binding: Data([7]), account: nil)
        let restored = try await disk.planCopy(binding: Data([8]), account: nil)
        XCTAssertNil(other)
        XCTAssertNil(rotated)
        XCTAssertEqual(restored?.plan, plan)
    }

    func testChangedVersionRequiresFreshReview() async throws {
        let api = PlanServer()
        let store = PersonalPlanStore(api: api, account: UUID(), disk: cache())
        await store.load()
        await api.change()
        await store.load(signing: try XCTUnwrap(store.copy?.plan))
        let count = await api.signatures
        XCTAssertEqual(count, 0)
        XCTAssertEqual(store.copy?.plan.updatedAt, "two")
        await store.load(signing: try XCTUnwrap(store.copy?.plan))
        XCTAssertEqual(store.copy?.plan.isAcknowledged, true)
    }

    func testOlderSessionUpgradesOnceAndSignOutBreaksBinding() async throws {
        let service = UUID().uuidString
        let keys = KeychainTokenStore(service: service)
        defer { try? keys.deleteTokens() }
        try keys.saveTokens(AuthTokens(accessToken: "synthetic", refreshToken: nil))
        let client = APIClient(tokenStore: KeychainTokenStore(service: service))
        let original = try await client.planBinding()
        let anotherLaunch = APIClient(tokenStore: KeychainTokenStore(service: service))
        let restored = try await anotherLaunch.planBinding()
        XCTAssertEqual(original, restored)
        try await anotherLaunch.logout()
        do {
            _ = try await client.planBinding()
            XCTFail("Signed-out account must not open an offline copy")
        } catch APIClientError.missingSession {}
        try keys.saveTokens(AuthTokens(accessToken: "synthetic", refreshToken: nil))
        let replacement = try await client.planBinding()
        XCTAssertNotEqual(original, replacement)
    }

    func testTransportAndOfflineBoundaries() async throws {
        let base = try XCTUnwrap(URL(string: "https://example.invalid"))
        for path in ["//example.com", "/api/v1/../../other", "/api/v1/me#fragment"] {
            XCTAssertThrowsError(try APIClient.liveURL(path, relativeTo: base))
        }
        XCTAssertTrue(APIClient.isNetworkOutage(URLError(.notConnectedToInternet)))
        XCTAssertFalse(APIClient.isNetworkOutage(LiveRequestError.status(401)))
        XCTAssertFalse(APIClient.isNetworkOutage(URLError(.serverCertificateUntrusted)))
    }
}
