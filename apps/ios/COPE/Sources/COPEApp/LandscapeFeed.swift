import CryptoKit
import Foundation
import ImageIO
import UniformTypeIdentifiers

/// File URLs only. No URL or path supplied by the manifest ever reaches a view.
struct DownloadedLandscape: Identifiable, Equatable, Sendable {
    let id, title, description, credit, license: String
    let day, night: URL
}

/// Public artwork is independent of patient data. The library controls the
/// device's update preference. Cache reads alone never start network work.
actor LandscapeFeed {
    static let shared = LandscapeFeed()
    private static let manifestLimit = 32 * 1024
    private static let imageLimit = 1024 * 1024

    enum Failure: Error { case invalidOrigin, invalidResponse, tooLarge, invalidManifest, invalidImage }

    typealias Fetch = @Sendable (URLSession, URLRequest, Int) async throws -> (Data, URLResponse)
    private let directory: URL
    private let now: @Sendable () -> Date
    private let fetch: Fetch
    private var indexURL: URL { directory.appendingPathComponent("current.json") }
    private var generation = UUID()
    private var active: (origin: URL, session: URLSession, task: Task<[DownloadedLandscape], Error>)?
    private var decoded = Set<String>()

    init(directory: URL = URL.cachesDirectory.appending(path: "COPE-Landscapes", directoryHint: .isDirectory),
         now: @escaping @Sendable () -> Date = { Date() },
         fetch: @escaping Fetch = LandscapeTransport.load) {
        self.directory = directory
        self.now = now
        self.fetch = fetch
    }

    func cached() -> [DownloadedLandscape] {
        guard let record = readRecord(), complete(record.manifest) else { return [] }
        return localScenes(record.manifest)
    }

    func refresh(baseURL: URL) async throws -> [DownloadedLandscape] {
        try Task.checkCancellation()
        let origin = try Self.origin(baseURL)
        let token = generation
        if let active {
            guard active.origin == origin else { throw Failure.invalidOrigin }
            let result = try await active.task.value
            guard token == generation else { throw CancellationError() }
            return result
        }
        let previous = readRecord()
        if let previous, previous.origin == origin, (0..<86_400).contains(now().timeIntervalSince(previous.date)),
           complete(previous.manifest) {
            return localScenes(previous.manifest)
        }
        let session = LandscapeTransport.session()
        let task = Task {
            try await publish(origin: origin, session: session, previous: previous?.manifest)
        }
        active = (origin, session, task)
        defer {
            if token == generation { active = nil }
            session.invalidateAndCancel()
        }
        let scenes = try await task.value
        guard token == generation else { throw CancellationError() }
        return scenes
    }

    func clear() throws {
        generation = UUID()
        active?.task.cancel()
        active?.session.invalidateAndCancel()
        active = nil
        decoded.removeAll()
        if FileManager.default.fileExists(atPath: directory.path) {
            try FileManager.default.removeItem(at: directory)
        }
    }

    private func publish(origin: URL, session: URLSession, previous: Manifest?) async throws -> [DownloadedLandscape] {
        let base = origin.appending(path: "api/v1/landscapes")
        let data = try await get(base.appending(path: "index.json"), kind: "application/json",
                                 limit: Self.manifestLimit, session: session)
        let manifest = try Manifest.parse(data)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)

        // A content hash names an immutable payload. Publish only the small index
        // atomically, then delete files no longer referenced by the committed index.
        var retained = previous?.hashes ?? []
        defer {
            // A cancelled worker may outlive clear() and a later opt-in.
            if !Task.isCancelled { prune(keeping: retained) }
        }
        for hash in manifest.hashes.sorted() {
            try Task.checkCancellation()
            if validFile(hash) { continue }
            let bytes = try await get(base.appending(path: hash + ".jpg"), kind: "image/jpeg",
                                      limit: Self.imageLimit, session: session)
            guard Self.digest(bytes) == hash, Self.isLandscapeJPEG(bytes) else { throw Failure.invalidImage }
            try bytes.write(to: imageURL(hash), options: .atomic)
            decoded.insert(hash)
        }
        try Task.checkCancellation()
        guard complete(manifest) else { throw Failure.invalidImage }
        let record = Record(origin: origin, date: now(), manifest: manifest)
        try JSONEncoder().encode(record).write(to: indexURL, options: .atomic)
        retained = manifest.hashes
        return localScenes(manifest)
    }

    private func get(_ url: URL, kind: String, limit: Int, session: URLSession) async throws -> Data {
        try Task.checkCancellation()
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData)
        request.httpMethod = "GET"
        request.httpShouldHandleCookies = false
        request.setValue(kind, forHTTPHeaderField: "Accept")
        let (data, response) = try await fetch(session, request, limit)
        // Opt-out can happen at each suspension, including while decoding a slow response.
        try Task.checkCancellation()
        guard let http = response as? HTTPURLResponse, http.statusCode == 200,
              http.url == url, http.mimeType == kind else { throw Failure.invalidResponse }
        guard data.count <= limit, http.expectedContentLength <= limit else { throw Failure.tooLarge }
        return data
    }

    private static func origin(_ url: URL) throws -> URL {
        guard var parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
              let host = parts.host, !host.isEmpty,
              parts.user == nil, parts.password == nil, parts.query == nil, parts.fragment == nil,
              parts.percentEncodedPath.isEmpty || parts.percentEncodedPath == "/",
              (1...65535).contains(parts.port ?? 443) else { throw Failure.invalidOrigin }
        var allowed = parts.scheme == "https"
        #if DEBUG
        allowed = allowed || (parts.scheme == "http" && parts.percentEncodedHost == "127.0.0.1")
        #endif
        guard allowed else { throw Failure.invalidOrigin }
        parts.path = ""
        guard let origin = parts.url else { throw Failure.invalidOrigin }
        return origin
    }

    private struct Record: Codable {
        let origin: URL
        let date: Date
        let manifest: Manifest
    }

    private struct Manifest: Codable {
        struct Scene: Codable {
            let id, title, description, credit, license, day, night: String
        }
        let version: Int
        let scenes: [Scene]
        var hashes: Set<String> { Set(scenes.flatMap { [$0.day, $0.night] }) }

        static func parse(_ bytes: Data) throws -> Self {
            // Codable ignores unknown keys. Reject unexpected fields, including
            // URLs, before accepting this deliberately narrow public contract.
            guard let raw = try? JSONSerialization.jsonObject(with: bytes) as? [String: Any],
                  raw.count == 2, let rows = raw["scenes"] as? [[String: Any]],
                  rows.count <= 12, rows.allSatisfy({ $0.count == 7 }),
                  let manifest = try? JSONDecoder().decode(Self.self, from: bytes),
                  manifest.isValid else { throw Failure.invalidManifest }
            return manifest
        }

        var isValid: Bool {
            func validText(_ value: String, _ maximum: Int) -> Bool {
                !value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty &&
                    value.unicodeScalars.count <= maximum && value.rangeOfCharacter(from: .controlCharacters) == nil
            }
            guard version == 1, scenes.count <= 12, Set(scenes.map(\.id)).count == scenes.count,
                  hashes.allSatisfy({ $0.wholeMatch(of: /[a-f0-9]{64}/) != nil }) else { return false }
            return scenes.allSatisfy {
                $0.id.wholeMatch(of: /[a-z][a-z0-9-]{0,30}/) != nil &&
                    validText($0.title, 50) && validText($0.description, 220) &&
                    validText($0.credit, 140) && validText($0.license, 140)
            }
        }
    }

    private func readRecord() -> Record? {
        guard let data = boundedFile(indexURL, limit: 2 * Self.manifestLimit),
              let record = try? JSONDecoder().decode(Record.self, from: data),
              record.manifest.isValid else { return nil }
        return record
    }

    private func boundedFile(_ url: URL, limit: Int) -> Data? {
        guard let values = try? url.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey, .isSymbolicLinkKey]),
              values.isRegularFile == true, values.isSymbolicLink != true,
              let length = values.fileSize, (1...limit).contains(length),
              let handle = try? FileHandle(forReadingFrom: url) else { return nil }
        defer { try? handle.close() }
        guard let data = try? handle.read(upToCount: limit + 1), data.count == length else { return nil }
        return data
    }

    private func imageURL(_ hash: String) -> URL { directory.appending(path: hash + ".jpg") }

    private func validFile(_ hash: String) -> Bool {
        guard let bytes = boundedFile(imageURL(hash), limit: Self.imageLimit), Self.digest(bytes) == hash else { return false }
        if decoded.contains(hash) { return true }
        guard Self.isLandscapeJPEG(bytes) else { return false }
        decoded.insert(hash)
        return true
    }

    private func complete(_ manifest: Manifest) -> Bool {
        manifest.hashes.allSatisfy(validFile)
    }

    private func localScenes(_ manifest: Manifest) -> [DownloadedLandscape] {
        manifest.scenes.map {
            DownloadedLandscape(id: $0.id, title: $0.title, description: $0.description,
                                credit: $0.credit, license: $0.license, day: imageURL($0.day), night: imageURL($0.night))
        }
    }

    private func prune(keeping hashes: Set<String>) {
        decoded.formIntersection(hashes)
        let files = FileManager.default
        guard let urls = try? files.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil) else { return }
        for url in urls where url.pathExtension == "jpg" && !hashes.contains(url.deletingPathExtension().lastPathComponent) {
            try? files.removeItem(at: url)
        }
    }

    private static func digest(_ bytes: Data) -> String {
        SHA256.hash(data: bytes).map { String(format: "%02x", $0) }.joined()
    }

    private static func isLandscapeJPEG(_ bytes: Data) -> Bool {
        autoreleasepool {
            guard bytes.starts(with: [0xff, 0xd8, 0xff]), bytes.suffix(2) == Data([0xff, 0xd9]),
                  let source = CGImageSourceCreateWithData(bytes as CFData, nil),
                  CGImageSourceGetType(source) as String? == UTType.jpeg.identifier,
                  CGImageSourceGetCount(source) == 1, CGImageSourceGetStatus(source) == .statusComplete,
                  let info = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
                  let width = info[kCGImagePropertyPixelWidth] as? Int,
                  let height = info[kCGImagePropertyPixelHeight] as? Int,
                  (900...2048).contains(width), (600...1536).contains(height),
                  width > height, width <= 2 * height,
                  (1...4).contains(info[kCGImagePropertyOrientation] as? Int ?? 1) else { return false }
            let options = [kCGImageSourceShouldCacheImmediately: true] as CFDictionary
            guard let image = CGImageSourceCreateImageAtIndex(source, 0, options),
                  image.width == width, image.height == height else { return false }
            return CGImageSourceGetStatusAtIndex(source, 0) == .statusComplete
        }
    }
}

/// Never share a session, credential store, cookies or redirects with the care API.
private final class LandscapeTransport: NSObject, URLSessionTaskDelegate {
    static func session() -> URLSession {
        let config = URLSessionConfiguration.ephemeral
        config.httpCookieStorage = nil
        config.httpShouldSetCookies = false
        config.urlCredentialStorage = nil
        config.urlCache = nil
        config.allowsCellularAccess = false
        config.allowsExpensiveNetworkAccess = false
        config.allowsConstrainedNetworkAccess = false
        config.waitsForConnectivity = false
        config.timeoutIntervalForRequest = 12
        config.timeoutIntervalForResource = 30
        return URLSession(configuration: config, delegate: LandscapeTransport(), delegateQueue: nil)
    }

    static func load(_ session: URLSession, _ request: URLRequest, _ limit: Int) async throws -> (Data, URLResponse) {
        let (stream, response) = try await session.bytes(for: request)
        defer { stream.task.cancel() }
        guard response.expectedContentLength <= limit else { throw LandscapeFeed.Failure.tooLarge }
        var data = Data()
        for try await byte in stream {
            guard data.count < limit else { throw LandscapeFeed.Failure.tooLarge }
            data.append(byte)
        }
        return (data, response)
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest) async -> URLRequest? { nil }

    func urlSession(_ session: URLSession, task: URLSessionTask,
                    didReceive challenge: URLAuthenticationChallenge) async -> (URLSession.AuthChallengeDisposition, URLCredential?) {
        challenge.protectionSpace.authenticationMethod == NSURLAuthenticationMethodServerTrust
            ? (.performDefaultHandling, nil) : (.cancelAuthenticationChallenge, nil)
    }
}
