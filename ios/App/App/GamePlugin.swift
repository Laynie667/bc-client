import Capacitor
import UIKit
import WebKit

// What the app's home screen (mobile/src, a web page inside the app) can ask of the phone: open an account's game,
// keep a password, keep its own files. Everything stays inside the app's own private folder. The same methods, the
// same answers and the same "game" event as android/.../GamePlugin.java (test/mobile.mjs checks the two lists match).
@objc(BCGamePlugin)
public class BCGamePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "BCGamePlugin"
    public let jsName = "BCGame"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "info", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "open", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "close", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "list", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "vaultSet", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "vaultHas", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "vaultClear", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "fileRead", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "fileWrite", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "fileList", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "fileDelete", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "deleteAccount", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setPrefs", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "askNotifications", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "batterySettings", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openUrl", returnType: CAPPluginReturnPromise),
    ]

    override public func load() {
        Games.listener = { [weak self] acct, info in
            var d: [String: Any] = ["acct": acct, "open": info != nil]
            if let info = info { d["info"] = info }
            self?.notifyListeners("game", data: d)
        }
    }

    private func acctOf(_ call: CAPPluginCall) -> String? {
        let a = call.getString("acct") ?? ""
        if Files.isId(a) { return a }
        call.reject("bad account id")
        return nil
    }

    // ── what this phone can do ─────────────────────────────────────
    @objc func info(_ call: CAPPluginCall) {
        Notes.granted { ok in
            DispatchQueue.main.async {
                call.resolve([
                    "platform": "ios",
                    "multiProfile": GameController.ownStores,
                    "docStart": true,
                    "webMessage": true,
                    "pip": false,
                    "ios": UIDevice.current.systemVersion,
                    "device": UIDevice.current.model,
                    "webView": "WebKit",
                    "notifications": ok,
                    "version": Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "",
                ])
            }
        }
    }

    // ── games ──────────────────────────────────────────────────────
    // boot: { acct: {id,label,loginName,autoRelog,autoLogin,rejoin,keepAlive}, url, tokens, fetchers, entries, conf, screen }
    @objc func open(_ call: CAPPluginCall) {
        guard let acct = acctOf(call) else { return }
        guard let boot = call.options["boot"] as? [String: Any] else { call.reject("nothing to open"); return }
        guard let a = boot["acct"] as? [String: Any], (a["id"] as? String) == acct else { call.reject("the account doesn't match"); return }
        guard GameController.isGame(URL(string: boot["url"] as? String ?? "")) else { call.reject("that's not the game's site"); return }
        guard JSONSerialization.isValidJSONObject(boot) else { call.reject("what the game gets didn't read"); return }
        do { try Files.write(Files.root("boot").appendingPathComponent(acct + ".json"), Files.json(boot)) }
        catch { call.reject("couldn't keep what the game gets: " + error.localizedDescription); return }
        let reload = call.getBool("reload") ?? false
        DispatchQueue.main.async {
            guard let root = Games.root else { call.reject("the app isn't ready yet"); return }
            NSLog("[BCC] open %@", acct)
            let r = root.open(acct, reload: reload)
            if let e = r.error { call.reject(e) } else { call.resolve(["already": r.already]) }
        }
    }

    @objc func close(_ call: CAPPluginCall) {
        guard let acct = acctOf(call) else { return }
        DispatchQueue.main.async { Games.close(acct); call.resolve() }
    }

    @objc func list(_ call: CAPPluginCall) {
        DispatchQueue.main.async { call.resolve(["games": Games.list()]) }
    }

    // ── a remembered password: set or cleared from here, never read back ──────────
    @objc func vaultSet(_ call: CAPPluginCall) {
        guard let acct = acctOf(call) else { return }
        let pw = call.getString("password") ?? ""
        if pw.isEmpty || pw.count > 200 { call.reject("no password"); return }
        do { try Vault.set(acct, pw); call.resolve() } catch { call.reject("couldn't keep it: " + error.localizedDescription) }
    }

    @objc func vaultHas(_ call: CAPPluginCall) {
        guard let acct = acctOf(call) else { return }
        call.resolve(["has": Vault.has(acct)])
    }

    @objc func vaultClear(_ call: CAPPluginCall) {
        guard let acct = acctOf(call) else { return }
        Vault.clear(acct)
        call.resolve()
    }

    // ── the home screen's own files (its state, the add-ons it keeps) ─────────────
    @objc func fileRead(_ call: CAPPluginCall) {
        do {
            let u = try Files.data(call.getString("path"))
            if Files.isFile(u) { call.resolve(["text": try Files.read(u)]) } else { call.resolve(["missing": true]) }
        } catch { call.reject(error.localizedDescription) }
    }

    @objc func fileWrite(_ call: CAPPluginCall) {
        do {
            let text = call.getString("text") ?? ""
            if text.utf16.count > 30 * 1_048_576 { call.reject("too big"); return }
            try Files.write(try Files.data(call.getString("path")), text)
            call.resolve()
        } catch { call.reject(error.localizedDescription) }
    }

    @objc func fileList(_ call: CAPPluginCall) {
        do {
            let dir = call.getString("dir") ?? ""
            let u = dir.isEmpty ? Files.root("data") : try Files.data(dir)
            call.resolve(["names": Files.list(u).filter { !$0.hasSuffix(".new") }])
        } catch { call.reject(error.localizedDescription) }
    }

    @objc func fileDelete(_ call: CAPPluginCall) {
        do { Files.removeTree(try Files.data(call.getString("path"))); call.resolve() }
        catch { call.reject(error.localizedDescription) }
    }

    // an account removed: its game closed, its password, add-on storage and the game's own storage for it all gone
    @objc func deleteAccount(_ call: CAPPluginCall) {
        guard let acct = acctOf(call) else { return }
        DispatchQueue.main.async {
            let wasOpen = Games.root?.games[acct] != nil
            Games.close(acct)
            Vault.clear(acct)
            Files.removeTree(Files.root("gm").appendingPathComponent(acct, isDirectory: true))
            Files.removeTree(Files.root("chat").appendingPathComponent(acct, isDirectory: true))   // (v0.14) its chat
            Files.removeTree(Files.root("boot").appendingPathComponent(acct + ".json"))
            // (the game's own storage for it, once its web view has really gone)
            DispatchQueue.main.asyncAfter(deadline: .now() + (wasOpen ? 1.5 : 0)) {
                guard #available(iOS 17.0, *), let id = Stores.forget(acct) else { call.resolve(["profileGone": false]); return }
                WKWebsiteDataStore.remove(forIdentifier: id) { err in
                    if let err = err { NSLog("[BCC] an account's storage stays for now: %@", err.localizedDescription) }
                    call.resolve(["profileGone": err == nil])
                }
            }
        }
    }

    // ── settings the phone keeps (none yet on an iPhone: it has no wake lock to hold) ───────
    @objc func setPrefs(_ call: CAPPluginCall) { call.resolve() }

    @objc func askNotifications(_ call: CAPPluginCall) {
        Notes.ask { ok in call.resolve(["granted": ok]) }
    }

    // (Android's battery settings page; an iPhone's nearest is the app's own page in Settings: notifications, background)
    @objc func batterySettings(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let u = URL(string: UIApplication.openSettingsURLString) else { call.reject("this phone has no such page"); return }
            UIApplication.shared.open(u)
            call.resolve()
        }
    }

    @objc func openUrl(_ call: CAPPluginCall) {
        guard let u = URL(string: call.getString("url") ?? ""), u.scheme?.lowercased() == "https" else { call.reject("only https links"); return }
        DispatchQueue.main.async { UIApplication.shared.open(u); call.resolve() }
    }
}
