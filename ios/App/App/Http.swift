import Foundation

// An add-on's web request (GM_xmlhttpRequest), made by the app so the game's page rules don't block it; only for an
// add-on that asked for it (@grant GM_xmlhttpRequest). The answer has the same shape the desktop's has. No cookies go
// with it and none are kept. The iPhone side of android/.../Http.java.
enum Http {
    private static let maxBytes = 25 * 1_048_576

    private static let session: URLSession = {
        let c = URLSessionConfiguration.ephemeral
        c.httpCookieStorage = nil
        c.httpShouldSetCookies = false
        c.urlCache = nil
        c.requestCachePolicy = .reloadIgnoringLocalCacheData
        return URLSession(configuration: c)
    }()

    static func request(_ o: [String: Any], base: URL?, done: @escaping ([String: Any]) -> Void) {
        let raw = o["url"] as? String ?? ""
        guard let u = URL(string: raw, relativeTo: base)?.absoluteURL,
              let scheme = u.scheme?.lowercased(), scheme == "https" || scheme == "http" else { done(err("only web addresses")); return }
        let method = (o["method"] as? String ?? "GET").uppercased()
        var ms = (o["timeout"] as? NSNumber)?.intValue ?? 0
        ms = ms > 0 ? min(120_000, ms) : 60_000
        var req = URLRequest(url: u, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: Double(ms) / 1000)
        req.httpMethod = method
        if let h = o["headers"] as? [String: Any] {
            for (k, v) in h where !k.isEmpty && !k.contains("\n") && !k.contains("\r") {
                req.setValue(v as? String ?? "\(v)", forHTTPHeaderField: k)
            }
        }
        if let data = o["data"] as? String, method != "GET", method != "HEAD" { req.httpBody = Data(data.utf8) }
        session.dataTask(with: req) { body, resp, error in
            if let e = error as? URLError, e.code == .timedOut { done(err("timed out", timeout: true)); return }
            if let e = error { done(err(e.localizedDescription)); return }
            guard let r = resp as? HTTPURLResponse else { done(err("no answer")); return }
            let b = body ?? Data()
            if b.count > maxBytes { done(err("the answer was over 25 MB")); return }
            var hs: [String] = []
            for (k, v) in r.allHeaderFields { hs.append("\(String(describing: k).lowercased()): \(v)") }
            done([
                "status": r.statusCode,
                "statusText": HTTPURLResponse.localizedString(forStatusCode: r.statusCode),
                "text": String(decoding: b, as: UTF8.self),
                "headers": hs.joined(separator: "\r\n"),
                "url": r.url?.absoluteString ?? u.absoluteString,
            ])
        }.resume()
    }

    static func err(_ why: String, timeout: Bool = false) -> [String: Any] {
        timeout ? ["error": why, "timeout": true] : ["error": why]
    }
}
