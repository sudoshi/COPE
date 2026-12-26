import Foundation

struct AppConfiguration: Equatable {
    let apiBaseURL: URL

    static func endpoint(_ raw: String?, allowDevelopment: Bool) -> URL? {
        guard let raw, var parts = URLComponents(string: raw),
              let host = parts.host, !host.isEmpty, !host.contains("$"),
              parts.user == nil, parts.password == nil, parts.query == nil, parts.fragment == nil,
              parts.path.isEmpty || parts.path == "/" else { return nil }
        if allowDevelopment {
            guard ["http", "https"].contains(parts.scheme) else { return nil }
        } else {
            guard parts.scheme == "https",
                  !["localhost", "127.0.0.1", "::1", "[::1]", "0.0.0.0"].contains(host.lowercased()) else { return nil }
        }
        parts.path = ""
        return parts.url
    }

    static var current: AppConfiguration {
        let bundled = Bundle.main.object(forInfoDictionaryKey: "COPEAPIBaseURL") as? String
        #if DEBUG
        let value = ProcessInfo.processInfo.environment["COPE_API_BASE_URL"] ?? bundled
        let url = endpoint(value, allowDevelopment: true)
        #else
        let url = endpoint(bundled, allowDevelopment: false)
        #endif
        // A packaging error must never send credentials to a fallback service.
        return AppConfiguration(apiBaseURL: url ?? URL(string: "https://configuration.invalid")!)
    }
}
