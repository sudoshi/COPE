import CryptoKit
import Foundation
import ImageIO
import UniformTypeIdentifiers
import XCTest
@testable import COPE

/// Never opens a socket. The suspended response deliberately ignores cancellation
/// to exercise an opt-out racing the last bytes from a transport.
private actor ArtServer {
    let index: Data
    let files: [String: Data]
    let status: Int
    let differentHost: Bool
    let wrongMIME: Bool
    private(set) var requested: [URLRequest] = []
    private(set) var anonymous = true
    private(set) var suspended = false
    private var pending: CheckedContinuation<Void, Never>?
    private let suspendFirstImage: Bool

    init(index: Data, files: [String: Data] = [:], status: Int = 200, differentHost: Bool = false,
         wrongMIME: Bool = false, suspendFirstImage: Bool = false) {
        self.index = index
        self.files = files
        self.status = status
        self.differentHost = differentHost
        self.wrongMIME = wrongMIME
        self.suspendFirstImage = suspendFirstImage
    }

    func fetch(_ session: URLSession, _ request: URLRequest, _ limit: Int) async throws -> (Data, URLResponse) {
        let url = try XCTUnwrap(request.url)
        let config = session.configuration
        let isIndex = url.lastPathComponent == "index.json"
        requested.append(request)
        if config.urlCredentialStorage != nil || config.httpCookieStorage != nil || config.urlCache != nil ||
            config.allowsExpensiveNetworkAccess || config.allowsConstrainedNetworkAccess || config.allowsCellularAccess ||
            config.waitsForConnectivity || config.httpShouldSetCookies || request.httpShouldHandleCookies ||
            request.httpMethod != "GET" || request.httpBody != nil || url.query != nil || url.fragment != nil ||
            request.value(forHTTPHeaderField: "Authorization") != nil || request.value(forHTTPHeaderField: "Cookie") != nil ||
            request.allHTTPHeaderFields?.count != 1 || limit != (isIndex ? 32_768 : 1_048_576) {
            anonymous = false
        }
        if suspendFirstImage && !isIndex && requested.count == 2 {
            suspended = true
            await withCheckedContinuation { pending = $0 }
        }
        let destination = differentHost ? URL(string: "https://elsewhere.invalid/" + url.lastPathComponent)! : url
        let mime = isIndex ? "application/json; charset=utf-8" : "image/jpeg"
        let response = HTTPURLResponse(url: destination, statusCode: status, httpVersion: nil,
                                       headerFields: ["Content-Type": wrongMIME ? "text/html" : mime])!
        let data = isIndex ? index : files[url.deletingPathExtension().lastPathComponent] ?? Data()
        return (data, response)
    }

    func resume() {
        pending?.resume()
        pending = nil
    }
}

final class LandscapeFeedTests: XCTestCase {
    private let origin = URL(string: "https://example.invalid:8443")!
    private let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString, directoryHint: .isDirectory)

    override func tearDownWithError() throws {
        if FileManager.default.fileExists(atPath: directory.path) { try FileManager.default.removeItem(at: directory) }
    }

    private func feed(_ server: ArtServer, day: Int = 0) -> LandscapeFeed {
        LandscapeFeed(directory: directory, now: { Date(timeIntervalSince1970: TimeInterval(day * 86_400)) },
                      fetch: { try await server.fetch($0, $1, $2) })
    }

    private func image(width: Int = 1200, height: Int = 800, shade: CGFloat = 0.4) throws -> Data {
        let context = try XCTUnwrap(CGContext(data: nil, width: width, height: height, bitsPerComponent: 8,
                                             bytesPerRow: 0, space: CGColorSpaceCreateDeviceGray(), bitmapInfo: 0))
        context.setFillColor(gray: shade, alpha: 1)
        context.fill(CGRect(x: 0, y: 0, width: width, height: height))
        let data = NSMutableData()
        let writer = try XCTUnwrap(CGImageDestinationCreateWithData(data, UTType.jpeg.identifier as CFString, 1, nil))
        CGImageDestinationAddImage(writer, try XCTUnwrap(context.makeImage()), nil)
        XCTAssertTrue(CGImageDestinationFinalize(writer))
        return data as Data
    }

    private func digest(_ data: Data) -> String {
        SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }

    private func scene(day: String, night: String) -> [String: String] {
        ["id": "coast", "title": "Tidal pools", "description": "Still water along the shore.",
         "credit": "Test artist", "license": "Test", "day": day, "night": night]
    }

    private func index(_ scenes: [[String: String]]) throws -> Data {
        try JSONSerialization.data(withJSONObject: ["version": 1, "scenes": scenes])
    }

    private func expectFailure(_ feed: LandscapeFeed, url: URL? = nil, file: StaticString = #filePath, line: UInt = #line) async {
        do {
            _ = try await feed.refresh(baseURL: url ?? origin)
            XCTFail("Expected refusal", file: file, line: line)
        } catch {}
    }

    @MainActor
    func testPublicCollectionDefaultsOnButRespectsAnExplicitOptOutAcrossLaunches() async throws {
        let suite = "cope.art.tests." + UUID().uuidString
        let preferences = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { preferences.removePersistentDomain(forName: suite) }
        let day = try image()
        let night = try image(shade: 0.12)
        let server = ArtServer(index: try index([scene(day: digest(day), night: digest(night))]),
                               files: [digest(day): day, digest(night): night])
        let cache = feed(server)
        let fresh = LandscapeLibrary(defaults: preferences, feed: cache, origin: origin)
        XCTAssertTrue(fresh.downloads)
        let initialCount = fresh.collection.count
        await fresh.onReturn()
        XCTAssertNil(fresh.issue)
        XCTAssertEqual(fresh.collection.count, initialCount + 1)
        let requests = await server.requested
        XCTAssertEqual(requests.count, 3)
        let anonymous = await server.anonymous
        XCTAssertTrue(anonymous)
        fresh.choose(try XCTUnwrap(fresh.collection.last))
        await fresh.setDownloads(false)
        XCTAssertEqual(fresh.collection.count, initialCount)
        XCTAssertNil(fresh.pinned)
        XCTAssertFalse(FileManager.default.fileExists(atPath: directory.path))
        let relaunched = LandscapeLibrary(defaults: preferences, feed: cache, origin: origin)
        XCTAssertFalse(relaunched.downloads)
        await relaunched.onReturn()
        await relaunched.refresh()
        let afterReturn = await server.requested
        XCTAssertEqual(afterReturn.count, requests.count)
        await relaunched.setDownloads(true)
        XCTAssertEqual(relaunched.collection.count, initialCount + 1)
        XCTAssertTrue(LandscapeLibrary(defaults: preferences, feed: cache, origin: origin).downloads)
    }

    func testAnonymousBoundedRequestsLocalURLsReuseAndDailyFreshness() async throws {
        let day = try image(width: 900, height: 600)
        let night = try image(width: 2048, height: 1536, shade: 0.15)
        let a = digest(day), b = digest(night)
        let row = scene(day: a, night: b)
        var other = row
        other["id"] = "lake-2"
        let server = ArtServer(index: try index([row, other]), files: [a: day, b: night])
        let first = try await feed(server).refresh(baseURL: origin)
        let fresh = try await feed(server).refresh(baseURL: origin)
        XCTAssertEqual(first, fresh)
        XCTAssertEqual(first.map(\.id), ["coast", "lake-2"])
        let item = try XCTUnwrap(first.first)
        XCTAssertTrue(item.day.isFileURL && item.night.isFileURL)
        XCTAssertEqual(try Data(contentsOf: item.day), day)
        XCTAssertEqual(try Data(contentsOf: item.night), night)
        let requests = await server.requested
        XCTAssertEqual(requests.count, 3)
        let paths = requests.compactMap { $0.url?.absoluteString }
        XCTAssertEqual(paths, (["index.json"] + [a, b].sorted().map { $0 + ".jpg" }).map {
            origin.absoluteString + "/api/v1/landscapes/" + $0
        })
        let anonymous = await server.anonymous
        XCTAssertTrue(anonymous)
        _ = try await feed(server, day: 1).refresh(baseURL: origin)
        let updated = await server.requested
        XCTAssertEqual(updated.count, 4, "A fresh manifest reuses immutable verified JPEGs")
    }

    func testAtomicFailureRecoveryAndExplicitWithdrawal() async throws {
        let oldImage = try image()
        let oldHash = digest(oldImage)
        let original = ArtServer(index: try index([scene(day: oldHash, night: oldHash)]), files: [oldHash: oldImage])
        let old = try await feed(original).refresh(baseURL: origin)
        let next = try image(shade: 0.6)
        let nextHash = digest(next)
        let missingHash = String(repeating: "f", count: 64)
        let broken = ArtServer(index: try index([scene(day: nextHash, night: missingHash)]),
                               files: [nextHash: next, missingHash: oldImage])
        await expectFailure(feed(broken, day: 1))
        let recovered = await feed(broken, day: 1).cached()
        XCTAssertEqual(recovered, old)
        XCTAssertFalse(FileManager.default.fileExists(atPath: directory.appending(path: nextHash + ".jpg").path))
        let empty = ArtServer(index: try index([]))
        let cleared = try await feed(empty, day: 1).refresh(baseURL: origin)
        XCTAssertTrue(cleared.isEmpty)
        XCTAssertFalse(FileManager.default.fileExists(atPath: try XCTUnwrap(old.first).day.path))
        _ = try await feed(empty, day: 1).refresh(baseURL: origin)
        let withdrawals = await empty.requested
        XCTAssertEqual(withdrawals.count, 1)
    }

    func testCacheEvictionOrTamperingIsRepairedEvenWhileFresh() async throws {
        let data = try image()
        let hash = digest(data)
        let server = ArtServer(index: try index([scene(day: hash, night: hash)]), files: [hash: data])
        let client = feed(server)
        let scenes = try await client.refresh(baseURL: origin)
        let item = try XCTUnwrap(scenes.first)
        try Data("damaged".utf8).write(to: item.day)
        let compromised = await client.cached()
        XCTAssertTrue(compromised.isEmpty)
        let replacement = try await client.refresh(baseURL: origin)
        XCTAssertEqual(replacement, scenes)
        XCTAssertEqual(try Data(contentsOf: item.day), data)
        let files = await server.requested
        XCTAssertEqual(files.count, 4)
    }

    func testRefusesMalformedOrOversizedManifestBeforeImages() async throws {
        let hash = String(repeating: "a", count: 64)
        let row = scene(day: hash, night: hash)
        var invalid = [try index([row, row]), try index(Array(repeating: row, count: 13)),
                       Data(#"{"version":2,"scenes":[]}"#.utf8), Data(#"{"version":1,"scenes":[],"url":"ignored"}"#.utf8),
                       Data(repeating: 0x20, count: 32_769)]
        for (key, value) in [
            ("id", "../coast"), ("id", "A"), ("id", String(repeating: "a", count: 32)),
            ("day", "https://elsewhere.invalid/test.jpg"), ("night", hash.uppercased()),
            ("title", String(repeating: "a", count: 51)), ("credit", "  "), ("description", "x\ntext"),
            ("description", String(repeating: "a", count: 221)), ("license", String(repeating: "a", count: 141)),
            ("extra", "field")
        ] {
            var changed = row
            changed[key] = value
            invalid.append(try index([changed]))
        }
        for bytes in invalid {
            let server = ArtServer(index: bytes)
            await expectFailure(feed(server))
            let calls = await server.requested
            XCTAssertEqual(calls.count, 1)
        }
    }

    func testRejectsCorruptOversizedPortraitAndOutOfBoundsImagesEvenWithCorrectDigest() async throws {
        let invalid = [
            Data([0xff, 0xd8, 0xff, 0x00, 0xff, 0xd9]), Data(repeating: 1, count: 1_048_577),
            try image(width: 899), try image(height: 599), try image(width: 2049, height: 1300),
            try image(width: 1800, height: 1537), try image(width: 1300, height: 600), try image(width: 900, height: 1200)
        ]
        for data in invalid {
            let hash = digest(data)
            let server = ArtServer(index: try index([scene(day: hash, night: hash)]), files: [hash: data])
            let client = feed(server)
            await expectFailure(client)
            let cached = await client.cached()
            XCTAssertTrue(cached.isEmpty)
        }
    }

    func testRejectsUnsafeOriginsAndRedirectedOrNonJSONResponses() async throws {
        let bytes = try index([])
        let server = ArtServer(index: bytes)
        var invalid = ["http://example.invalid", "http://localhost:38421", "http://127.0.0.2",
                       "https://user@example.invalid", "https://example.invalid?account=example",
                       "https://example.invalid/#fragment", "https://example.invalid/x", "file:///tmp/"]
        #if !DEBUG
        invalid.append("http://127.0.0.1:38421")
        #endif
        for raw in invalid { await expectFailure(feed(server), url: try XCTUnwrap(URL(string: raw))) }
        let blocked = await server.requested
        XCTAssertTrue(blocked.isEmpty)
        for bad in [ArtServer(index: bytes, status: 302), ArtServer(index: bytes, status: 503),
                    ArtServer(index: bytes, differentHost: true), ArtServer(index: bytes, wrongMIME: true)] {
            await expectFailure(feed(bad))
        }
        #if DEBUG
        _ = try await feed(server).refresh(baseURL: URL(string: "http://127.0.0.1:38421")!)
        let loopback = await server.requested
        XCTAssertEqual(loopback.count, 1)
        #endif
    }

    func testOptOutCancelsCoalescedRefreshAndPreventsRepopulation() async throws {
        let day = try image()
        let night = try image(shade: 0.1)
        let a = digest(day), b = digest(night)
        let server = ArtServer(index: try index([scene(day: a, night: b)]), files: [a: day, b: night],
                               suspendFirstImage: true)
        let client = feed(server)
        let base = origin
        let first = Task { try await client.refresh(baseURL: base) }
        let second = Task { try await client.refresh(baseURL: base) }
        for _ in 0..<200 {
            if await server.suspended { break }
            try await Task.sleep(for: .milliseconds(5))
        }
        let suspended = await server.suspended
        XCTAssertTrue(suspended)
        try await client.clear()
        await server.resume()
        for task in [first, second] {
            do {
                _ = try await task.value
                XCTFail("A cancelled refresh must not publish a result")
            } catch is CancellationError {}
        }
        let calls = await server.requested
        XCTAssertEqual(calls.count, 2, "No further download after opt-out")
        let cached = await client.cached()
        XCTAssertTrue(cached.isEmpty)
        XCTAssertFalse(FileManager.default.fileExists(atPath: directory.path))
        try await client.clear()
    }
}
