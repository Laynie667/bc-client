import Foundation
import Security

// A remembered password (only ever one the player typed in herself and asked the app to keep), for signing back in
// after a drop or a crash. It's kept in the phone's own keychain, for this phone only: never in a backup, never synced
// to other devices. The home screen can set it or clear it, never read it back. Only a game window reads it, to hand it
// to the game's own sign-in (LoginDoLogin) on the game's own site. The iPhone side of android/.../Vault.java.
enum Vault {
    private static let service = "club.bcclient.app.vault"

    private static func query(_ acct: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: service,
         kSecAttrAccount as String: acct]
    }

    static func set(_ acct: String, _ password: String) throws {
        guard Files.isId(acct) else { throw BCCError("bad account") }
        SecItemDelete(query(acct) as CFDictionary)
        var q = query(acct)
        q[kSecValueData as String] = Data(password.utf8)
        q[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        let s = SecItemAdd(q as CFDictionary, nil)
        if s != errSecSuccess { throw BCCError("the keychain said no (\(s))") }
    }

    static func has(_ acct: String) -> Bool {
        guard Files.isId(acct) else { return false }
        var q = query(acct)
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        return SecItemCopyMatching(q as CFDictionary, nil) == errSecSuccess
    }

    static func get(_ acct: String) -> String? {
        guard Files.isId(acct) else { return nil }
        var q = query(acct)
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var out: CFTypeRef?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let d = out as? Data else { return nil }
        return String(data: d, encoding: .utf8)
    }

    static func clear(_ acct: String) {
        guard Files.isId(acct) else { return }
        SecItemDelete(query(acct) as CFDictionary)
    }

    // (the keychain outlives the app on an iPhone: a fresh install starts with none of an old install's passwords)
    static func clearAll() {
        SecItemDelete([kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service] as CFDictionary)
    }
}
