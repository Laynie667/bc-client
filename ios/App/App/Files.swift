import Foundation

// The app's own files, all inside its private folder (Application Support/bcc: nothing else on the phone can read
// them, and they're left out of backups):
//   data/...            what the home screen keeps (its state, the add-ons' kept copies): read and written through BCGame
//   boot/<acct>.json    what one game page gets (written by BCGame.open, read by GameController)
//   gm/<acct>/<id>.json each account's own storage for each add-on (GM_setValue)
//   stores.json         which of WebKit's storage boxes is each account's (iOS 17 and newer)
// The iPhone side of android/.../Files.java.
enum Files {
    // an account or add-on id: letters, digits, - and _ (the home screen makes them; anything else is refused)
    private static let idPattern = try! NSRegularExpression(pattern: "^[A-Za-z0-9_-]{1,64}$")
    // a path under data/: plain names, no "..", no leading slash
    private static let relPattern = try! NSRegularExpression(pattern: "^[A-Za-z0-9_.-]{1,80}(/[A-Za-z0-9_.-]{1,80}){0,3}$")

    private static func matches(_ re: NSRegularExpression, _ s: String) -> Bool {
        re.firstMatch(in: s, range: NSRange(s.startIndex..., in: s)) != nil
    }

    static func isId(_ s: String?) -> Bool {
        guard let s = s else { return false }
        return matches(idPattern, s)
    }

    static let base: URL = {
        let fm = FileManager.default
        var u = fm.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("bcc", isDirectory: true)
        try? fm.createDirectory(at: u, withIntermediateDirectories: true)
        var v = URLResourceValues()
        v.isExcludedFromBackup = true
        try? u.setResourceValues(v)
        return u
    }()

    static func root(_ dir: String) -> URL { base.appendingPathComponent(dir, isDirectory: true) }

    static func data(_ rel: String?) throws -> URL {
        guard let rel = rel, matches(relPattern, rel), !rel.contains("..") else { throw BCCError("not a path the app keeps: \(rel ?? "")") }
        return root("data").appendingPathComponent(rel)
    }

    static func read(_ u: URL) throws -> String { try String(contentsOf: u, encoding: .utf8) }

    // written whole or not at all
    static func write(_ u: URL, _ text: String) throws {
        try FileManager.default.createDirectory(at: u.deletingLastPathComponent(), withIntermediateDirectories: true)
        try Data(text.utf8).write(to: u, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }

    static func isFile(_ u: URL) -> Bool {
        var dir: ObjCBool = false
        return FileManager.default.fileExists(atPath: u.path, isDirectory: &dir) && !dir.boolValue
    }

    static func list(_ u: URL) -> [String] {
        (try? FileManager.default.contentsOfDirectory(atPath: u.path)) ?? []
    }

    static func removeTree(_ u: URL) { try? FileManager.default.removeItem(at: u) }

    // a piece of the app itself (bcc/shim.js and friends, put in by tools/build-mobile.js)
    static func bundled(_ name: String) -> String? {
        guard let u = Bundle.main.url(forResource: name, withExtension: nil, subdirectory: "bcc") else { return nil }
        return try? String(contentsOf: u, encoding: .utf8)
    }

    // ── JSON in and out ────────────────────────────────────────────
    static func json(_ v: Any) -> String {
        guard JSONSerialization.isValidJSONObject(v), let d = try? JSONSerialization.data(withJSONObject: v) else { return "{}" }
        return String(decoding: d, as: UTF8.self)
    }

    static func parse(_ s: String) -> [String: Any]? {
        (try? JSONSerialization.jsonObject(with: Data(s.utf8))) as? [String: Any]
    }

    // a string as a JavaScript string literal (JSON's quoting is JavaScript's)
    static func jsString(_ s: String) -> String {
        let a = json([s])
        return String(a.dropFirst().dropLast())
    }
}

// Each account's own storage box in WebKit (cookies, the game's local storage, FUSAM's picks), named by an id kept here.
// iOS 17 and newer; older ones have one box for every account.
enum Stores {
    private static var file: URL { Files.base.appendingPathComponent("stores.json") }
    private static let lock = NSLock()

    private static func load() -> [String: String] {
        guard let t = try? Files.read(file), let o = Files.parse(t) else { return [:] }
        return o.compactMapValues { $0 as? String }
    }

    static func uuid(for acct: String) -> UUID {
        lock.lock(); defer { lock.unlock() }
        var all = load()
        if let s = all[acct], let u = UUID(uuidString: s) { return u }
        let u = UUID()
        all[acct] = u.uuidString
        try? Files.write(file, Files.json(all))
        return u
    }

    static func forget(_ acct: String) -> UUID? {
        lock.lock(); defer { lock.unlock() }
        var all = load()
        guard let s = all.removeValue(forKey: acct) else { return nil }
        try? Files.write(file, Files.json(all))
        return UUID(uuidString: s)
    }
}

struct BCCError: LocalizedError {
    let message: String
    init(_ m: String) { message = m }
    var errorDescription: String? { message }
}
