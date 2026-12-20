import Foundation

struct NativeNavigation {
    static let callbackPath = "/auth/callback"
    let appHost: String
    let gatewayHost: String
    let appSlug: String

    func isWebURL(_ url: URL) -> Bool {
        url.scheme == "https" && url.host != nil && url.user == nil && url.password == nil
            && (url.port == nil || url.port == 443)
    }

    func isAppURL(_ url: URL) -> Bool {
        isWebURL(url) && url.host == appHost
    }

    func isCallback(_ url: URL) -> Bool {
        isAppURL(url) && url.path == Self.callbackPath
    }

    func loginURL(from url: URL, state: String) -> URL? {
        guard isWebURL(url), url.host == gatewayHost, url.path == "/start",
              var start = URLComponents(url: url, resolvingAgainstBaseURL: false),
              start.queryItems?.filter({ $0.name == "app" }).map(\.value) == [appSlug] else { return nil }

        var callback = URLComponents()
        callback.scheme = "https"
        callback.host = appHost
        callback.path = Self.callbackPath
        callback.queryItems = [URLQueryItem(name: "native_state", value: state)]
        start.fragment = nil
        start.queryItems = [
            URLQueryItem(name: "app", value: appSlug),
            URLQueryItem(name: "return_to", value: callback.url?.absoluteString),
        ]
        return start.url
    }

    func confirmedCallback(_ url: URL, state: String) -> URL? {
        guard isCallback(url), var callback = URLComponents(url: url, resolvingAgainstBaseURL: false),
              let parameters = callback.queryItems,
              parameters.filter({ $0.name == "native_state" }).map(\.value) == [state] else { return nil }
        let allowed = parameters.filter { ["gateway_code", "error", "error_description"].contains($0.name) }
        guard allowed.contains(where: { ["gateway_code", "error"].contains($0.name) && $0.value?.isEmpty == false }),
              Set(allowed.map(\.name)).count == allowed.count else { return nil }
        callback.queryItems = allowed
        callback.fragment = nil
        return callback.url
    }
}
