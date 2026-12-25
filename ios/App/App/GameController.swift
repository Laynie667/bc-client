import UIKit
import WebKit

// One account's game: its own WKWebView with its own storage (iOS 17 and newer), and the client's bridge, helper and
// add-ons put into the game's page before the game's own scripts. The iPhone port of android/.../GameActivity.java:
// the same messages both ways, the same signing back in, the same crash restart.
//
// What goes into the page first (compose): the bccNative door (Android's WebView gives the game's sites one; here it's
// made from WebKit's message handler), then assets bcc/shim.js (the bridge), agent.js (the helper, the desktop's own
// file), runner.js (the add-ons). An iPhone can't limit a page script to some sites, so the whole thing checks it's
// on the game's own site first, and the app checks every message's site and frame again before acting on it.
final class GameController: UIViewController, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    static let gameDomains = ["bondageprojects.elementfx.com", "bondage-europe.com", "bondageeurope.com", "bondage-asia.com", "bondageprojects.com"]

    static func isGame(_ u: URL?) -> Bool {
        guard let u = u, u.scheme?.lowercased() == "https", let h = u.host?.lowercased() else { return false }
        return gameDomains.contains { h == $0 || h.hasSuffix("." + $0) }
    }

    let acct: String
    private(set) var label = "Game"
    private var boot: [String: Any] = [:]
    private(set) var account: [String: Any] = [:]
    private(set) var web: WKWebView?
    private var bootURL = URL(string: "https://bondageprojects.elementfx.com/")!
    private var shim = "", agent = "", runner = ""
    private var tokens: [String: String] = [:]
    private var fetchers = Set<String>()
    private var gm: [String: [String: String]] = [:]
    private var gmDirty = Set<String>()
    private(set) var status: [String: Any] = [:]
    private var menu: [[String: Any]] = []
    private var askSeq = 0
    private var asks: [String: (Any?) -> Void] = [:]
    // signing in again (only with a password she asked the app to keep, only on the game's own site)
    private var loginTries = 0
    private var loginAt: TimeInterval = 0
    private var loginPaused = false, autoLoginDone = false
    // after a crash: back into the room it was in
    private var restoreRoom = ""
    private var restoreUntil: TimeInterval = 0
    private var crashes: [TimeInterval] = []
    private var reloadWhenBack = false
    // the game's screen (from the home screen's settings)
    private(set) var full = true, keepOn = true, landscape = false
    var keepAlive: Bool { account["keepAlive"] as? Bool ?? false }
    // (an account set to keep running in the background: the home screen gives its helper a frame timer for that)
    var fullSpeed: Bool { (((boot["conf"] as? [String: Any])?["pumpMs"] as? NSNumber)?.intValue ?? 0) > 0 }
    private var saveTimer: Timer?, refreshTimer: Timer?
    private let menuButton = UIButton(type: .system)
    private var holding = false

    init?(acct: String) {
        guard Files.isId(acct) else { return nil }
        self.acct = acct
        super.init(nibName: nil, bundle: nil)
        guard let s = Files.bundled("shim.js"), let a = Files.bundled("agent.js"), let r = Files.bundled("runner.js") else {
            NSLog("[BCC] the app is missing a piece of itself (bcc/shim.js, agent.js or runner.js)")
            return nil
        }
        shim = s; agent = a; runner = r
        guard readBoot() else { NSLog("[BCC] a game with nothing to open"); return nil }
    }

    required init?(coder: NSCoder) { fatalError("not from a storyboard") }

    deinit { web?.configuration.userContentController.removeScriptMessageHandler(forName: "bccNative") }

    // ── what this game gets (written by BCGame.open) ──────────────────
    @discardableResult
    private func readBoot() -> Bool {
        guard let text = try? Files.read(Files.root("boot").appendingPathComponent(acct + ".json")),
              let o = Files.parse(text),
              let a = o["acct"] as? [String: Any], (a["id"] as? String) == acct,
              let url = URL(string: o["url"] as? String ?? ""), Self.isGame(url) else { return false }
        boot = o
        account = a
        bootURL = url
        label = (a["label"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? "Game"
        tokens = [:]
        for (k, v) in o["tokens"] as? [String: Any] ?? [:] { if let s = v as? String { tokens[k] = s } }
        fetchers = Set((o["fetchers"] as? [Any] ?? []).compactMap { $0 as? String })
        let screen = o["screen"] as? [String: Any]
        full = screen?["full"] as? Bool ?? true
        keepOn = screen?["keepOn"] as? Bool ?? true
        landscape = screen?["landscape"] as? Bool ?? false
        loadGm()
        return true
    }

    // ── the window ─────────────────────────────────────────────────
    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black
        makeWebView()
        let cfg = UIImage.SymbolConfiguration(pointSize: 22, weight: .regular)
        menuButton.setImage(UIImage(systemName: "ellipsis.circle.fill", withConfiguration: cfg), for: .normal)
        menuButton.tintColor = .white
        menuButton.alpha = 0.45
        menuButton.frame = CGRect(x: 0, y: 0, width: 40, height: 40)
        menuButton.accessibilityLabel = "The client's menu"
        menuButton.addTarget(self, action: #selector(showMenu), for: .touchUpInside)
        menuButton.addGestureRecognizer(UIPanGestureRecognizer(target: self, action: #selector(dragMenu(_:))))
        view.addSubview(menuButton)
        web?.load(URLRequest(url: bootURL))
        NSLog("[BCC] %@: opening %@ (%@)", label, bootURL.absoluteString, Self.ownStores ? "own storage" : "shared storage")
    }

    static var ownStores: Bool { if #available(iOS 17.0, *) { return true } else { return false } }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        placeMenuButton()
    }

    // (the menu's little button: where she last dragged it, else the top left, in the black edge beside the game when
    // the phone has one)
    private var buttonKey: String { "bcc.menuButton." + (view.bounds.width > view.bounds.height ? "wide" : "tall") }

    private func placeMenuButton() {
        let b = view.bounds, ins = view.safeAreaInsets
        guard b.width > 0 else { return }
        var c: CGPoint
        if let s = UserDefaults.standard.array(forKey: buttonKey) as? [Double], s.count == 2 {
            c = CGPoint(x: s[0] * b.width, y: s[1] * b.height)
        } else {
            c = CGPoint(x: ins.left >= 40 ? ins.left / 2 : ins.left + 22, y: ins.top + 26)
        }
        c.x = min(max(20, c.x), b.width - 20)
        c.y = min(max(20, c.y), b.height - 20)
        menuButton.center = c
        view.bringSubviewToFront(menuButton)
    }

    @objc private func dragMenu(_ g: UIPanGestureRecognizer) {
        let p = g.location(in: view), b = view.bounds
        menuButton.center = CGPoint(x: min(max(20, p.x), b.width - 20), y: min(max(20, p.y), b.height - 20))
        if g.state == .ended || g.state == .cancelled {
            UserDefaults.standard.set([Double(menuButton.center.x / b.width), Double(menuButton.center.y / b.height)], forKey: buttonKey)
        }
    }

    private func makeWebView() {
        let c = WKWebViewConfiguration()
        // each account its own storage: its own cookies, the game's storage, FUSAM's picks
        if #available(iOS 17.0, *) { c.websiteDataStore = WKWebsiteDataStore(forIdentifier: Stores.uuid(for: acct)) }
        c.allowsInlineMediaPlayback = true
        c.mediaTypesRequiringUserActionForPlayback = []
        c.allowsAirPlayForMediaPlayback = false
        c.preferences.javaScriptCanOpenWindowsAutomatically = false
        c.defaultWebpagePreferences.allowsContentJavaScript = true
        c.userContentController.add(WeakHandler(self), name: "bccNative")
        let w = WKWebView(frame: view.bounds, configuration: c)
        w.navigationDelegate = self
        w.uiDelegate = self
        w.isOpaque = false
        w.backgroundColor = .black
        w.scrollView.backgroundColor = .black
        w.scrollView.contentInsetAdjustmentBehavior = .never
        w.scrollView.bounces = false
        w.allowsBackForwardNavigationGestures = false
        w.allowsLinkPreview = false
        #if DEBUG
        if #available(iOS 16.4, *) { w.isInspectable = true }
        #endif
        w.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(w)
        let g = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            w.leadingAnchor.constraint(equalTo: g.leadingAnchor), w.trailingAnchor.constraint(equalTo: g.trailingAnchor),
            w.topAnchor.constraint(equalTo: g.topAnchor), w.bottomAnchor.constraint(equalTo: g.bottomAnchor),
        ])
        web = w
        installScript()
    }

    // what goes into the page first: the door, the bridge (with this account's add-on storage and keys), the helper, the add-ons
    private func compose() -> String {
        let b: [String: Any] = ["gm": gm, "tokens": tokens, "conf": boot["conf"] as? [String: Any] ?? [:]]
        let entries = boot["entries"] as? [Any] ?? []
        let sites = Files.json(Self.gameDomains)
        return """
        ;(function(){
        var h = String(location.hostname || "").toLowerCase(), D = \(sites);
        if (location.protocol !== "https:" || !D.some(function (d) { return h === d || h.slice(-(d.length + 1)) === "." + d; })) return;
        if (!window.bccNative && window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.bccNative) {
          var H = window.webkit.messageHandlers.bccNative;
          var door = { onmessage: null, postMessage: function (s) { H.postMessage(String(s)); } };
          Object.defineProperty(door, "__in", { value: function (s) { var f = door.onmessage; if (typeof f === "function") { try { f({ data: s }); } catch (e) {} } } });
          Object.defineProperty(window, "bccNative", { value: door, configurable: false, writable: false, enumerable: false });
        }
        (function(){var BOOT=\(Files.json(b));
        \(shim)
        })();
        \(agent)
        ;(function(){var ENTRIES=\(Files.json(entries));
        \(runner)
        })();
        })();
        """
    }

    private func installScript() {
        guard let ucc = web?.configuration.userContentController else { return }
        ucc.removeAllUserScripts()
        ucc.addUserScript(WKUserScript(source: compose(), injectionTime: .atDocumentStart, forMainFrameOnly: true))
    }

    // ── the page's messages ─────────────────────────────────────────
    func userContentController(_ ucc: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.webView === web, message.frameInfo.isMainFrame else { return }
        let o = message.frameInfo.securityOrigin
        guard o.protocol == "https", Self.isGame(URL(string: "https://" + o.host)) else { return }
        guard let s = message.body as? String, let m = Files.parse(s) else { return }
        switch m["t"] as? String ?? "" {
        case "gm": gmSet(m)
        case "xhr": xhr(m)
        case "status": if let st = m["s"] as? [String: Any] { onStatus(st) }
        case "answer": if let id = m["ask"] as? String, let a = asks.removeValue(forKey: id) { a(m["v"]) }
        case "notify": alert(m["n"] as? [String: Any])
        case "menu": menu = (m["list"] as? [Any] ?? []).compactMap { $0 as? [String: Any] }
        case "log": NSLog("[BCC] %@ page: %@", label, String(describing: m["e"] ?? "").replacingOccurrences(of: "\n", with: " "))
        default: break
        }
    }

    private func send(_ type: String, _ d: [String: Any]) {
        guard let web = web, Self.isGame(web.url) else { return }
        let s = Files.json(["type": type, "d": d])
        web.evaluateJavaScript("window.bccNative&&window.bccNative.__in(" + Files.jsString(s) + ")", completionHandler: nil)
    }

    private func ask(_ type: String, _ d: [String: Any], _ answer: ((Any?) -> Void)? = nil) {
        askSeq += 1
        let id = "a\(askSeq)"
        var d = d
        d["ask"] = id
        if let answer = answer {
            asks[id] = answer
            DispatchQueue.main.asyncAfter(deadline: .now() + 30) { [weak self] in self?.asks.removeValue(forKey: id) }
        }
        send(type, d)
    }

    private func own(_ id: String?, _ tok: String?) -> Bool {
        guard let id = id, let tok = tok, !tok.isEmpty else { return false }
        return tokens[id] == tok
    }

    // ── an add-on's own storage (GM_setValue): kept per account, per add-on ─────────
    private func gmFile(_ id: String) -> URL {
        Files.root("gm").appendingPathComponent(acct, isDirectory: true).appendingPathComponent(id + ".json")
    }

    private func loadGm() {
        gm = [:]
        for id in tokens.keys where Files.isId(id) {
            var v: [String: String] = [:]
            if let t = try? Files.read(gmFile(id)), let o = Files.parse(t) {
                for (k, x) in o { if let s = x as? String { v[k] = s } }
            }
            gm[id] = v
        }
    }

    private func gmSet(_ m: [String: Any]) {
        let k = m["k"] as? String ?? ""
        guard let id = m["id"] as? String, own(id, m["tok"] as? String), !k.isEmpty else { return }
        var store = gm[id] ?? [:]
        if let v = m["v"] as? String { store[k] = v } else { store.removeValue(forKey: k) }
        gm[id] = store
        gmDirty.insert(id)
        saveTimer?.invalidate()
        saveTimer = Timer.scheduledTimer(withTimeInterval: 2, repeats: false) { [weak self] _ in self?.saveGm() }
        // (a reload, the game's or ours, should start from what the add-ons have now)
        refreshTimer?.invalidate()
        refreshTimer = Timer.scheduledTimer(withTimeInterval: 5, repeats: false) { [weak self] _ in self?.installScript() }
    }

    func saveGm() {
        let out: [(URL, String)] = gmDirty.compactMap { id in gm[id].map { (gmFile(id), Files.json($0)) } }
        gmDirty.removeAll()
        guard !out.isEmpty else { return }
        DispatchQueue.global(qos: .utility).async {
            for (u, t) in out {
                do { try Files.write(u, t) } catch { NSLog("[BCC] couldn't keep an add-on's storage: %@", error.localizedDescription) }
            }
        }
    }

    // ── an add-on's web request ────────────────────────────────────
    private func xhr(_ m: [String: Any]) {
        let req = m["req"] as? String ?? ""
        guard let id = m["id"] as? String, own(id, m["tok"] as? String), let o = m["o"] as? [String: Any] else { return }
        if !fetchers.contains(id) { xhrDone(req, Http.err("this add-on didn't ask to make web requests (@grant GM_xmlhttpRequest)")); return }
        Http.request(o, base: web?.url) { r in DispatchQueue.main.async { [weak self] in self?.xhrDone(req, r) } }
    }

    private func xhrDone(_ req: String, _ r: [String: Any]) { send("xhr", ["id": req, "r": r]) }

    // ── where the game is, every couple of seconds ──────────────────
    private func onStatus(_ s: [String: Any]) {
        status = s
        Games.changed(acct)
        signIn()
    }

    private func signIn() {
        let screen = status["screen"] as? String ?? ""
        let onLogin = screen == "Login", onRelog = screen == "Relog"
        let now = Date().timeIntervalSince1970
        if !onLogin && !onRelog {
            if ((status["member"] as? NSNumber)?.intValue ?? 0) > 0 { loginTries = 0; loginPaused = false; rejoin() }
            return
        }
        if !(status["connected"] as? Bool ?? false) || (status["loginBusy"] as? Bool ?? false) || ((status["queue"] as? NSNumber)?.intValue ?? -1) >= 0 { return }
        let name = account["loginName"] as? String ?? ""
        if name.isEmpty || !Vault.has(acct) { return }
        let relog = account["autoRelog"] as? Bool ?? false, login = account["autoLogin"] as? Bool ?? false
        let fresh = now < restoreUntil
        let wanted = onRelog ? relog : (relog && fresh) || (login && !autoLoginDone)
        if !wanted || loginPaused || now - loginAt < 20 { return }
        if loginTries > 0, (status["loginError"] as? String ?? "").contains("InvalidNamePassword") {
            loginPaused = true
            Notes.post(acct: acct, title: label + ": the saved password didn't work", body: "Type it again in the account's settings in the app.")
            return
        }
        if loginTries >= 3 { loginPaused = true; return }
        guard Self.isGame(web?.url), let pw = Vault.get(acct) else { return }
        loginTries += 1
        loginAt = now
        if onLogin { autoLoginDone = true }
        ask("login", ["name": name, "pw": pw])
    }

    private func rejoin() {
        if restoreUntil == 0 { return }
        let room = restoreRoom
        let go = Date().timeIntervalSince1970 < restoreUntil && !room.isEmpty && (account["rejoin"] as? Bool ?? true)
        restoreUntil = 0
        restoreRoom = ""
        if go { ask("join", ["room": room]) }
    }

    // ── the page died (out of memory, or the phone took it back): a fresh one, signed back in, back in the room ──
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        guard webView === web else { return }
        let now = Date().timeIntervalSince1970
        let recent = crashes.filter { now - $0 < 600 }.count
        crashes.append(now)
        if crashes.count > 5 { crashes.removeFirst(crashes.count - 5) }
        restoreRoom = status["room"] as? String ?? ""
        restoreUntil = now + 300
        loginTries = 0
        loginPaused = false
        asks.removeAll()
        NSLog("[BCC] %@: the game's page stopped (out of memory, or the phone took it back)", label)
        if recent >= 4 {
            Notes.post(acct: acct, title: label + ": the game keeps crashing", body: "The app stopped restarting it. Try safe mode (no add-ons) from the app's home screen.")
            return
        }
        // (while the app's away the phone won't let a page start: it starts again when she's back)
        if UIApplication.shared.applicationState == .background { reloadWhenBack = true; return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { [weak self] in
            guard let self = self, self.web === webView else { return }
            webView.load(URLRequest(url: self.bootURL))
        }
    }

    func appBack() {
        if reloadWhenBack, let w = web { reloadWhenBack = false; restoreUntil = Date().timeIntervalSince1970 + 300; w.load(URLRequest(url: bootURL)) }
        hold(false)
    }

    // ── opened again from the home screen with new add-ons or settings: the page starts over with them ──
    func restart() {
        saveGm()
        guard readBoot() else { return }
        installScript()
        web?.load(URLRequest(url: bootURL))
    }

    func reload() { web?.reload() }

    func stop() {
        saveGm()
        saveTimer?.invalidate()
        refreshTimer?.invalidate()
        asks.removeAll()
        hold(false)
        web?.stopLoading()
        web?.configuration.userContentController.removeScriptMessageHandler(forName: "bccNative")
        web?.configuration.userContentController.removeAllUserScripts()
        web?.removeFromSuperview()
        web = nil
    }

    // ── kept connected while she's in other apps (best effort: iOS decides in the end) ─────────────
    // A page playing sound is one WebKit keeps running while the app is away (with the app's audio background mode),
    // so a game kept connected plays an inaudible tone then. KeepAlive does the same for the app itself.
    func hold(_ on: Bool) {
        guard on != holding, let w = web, Self.isGame(w.url) else { return }
        holding = on
        let js = on
            ? "(function(){try{var w=window;if(w.__bccHold)return;var C=w.AudioContext||w.webkitAudioContext;if(!C)return;var c=new C(),o=c.createOscillator(),g=c.createGain();g.gain.value=0.0001;o.frequency.value=30;o.connect(g);g.connect(c.destination);o.start();if(c.resume)c.resume();w.__bccHold=c;}catch(e){}})();"
            : "(function(){var c=window.__bccHold;if(c){try{c.close();}catch(e){}window.__bccHold=null;}})();"
        w.evaluateJavaScript(js, completionHandler: nil)
    }

    // ── where the page may go: the game's own sites here, anything else in Safari ──────────
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let u = action.request.url
        if let f = action.targetFrame, !f.isMainFrame { decisionHandler(.allow); return }   // (frames inside the page: the page's own business)
        if action.targetFrame != nil, Self.isGame(u) || u?.absoluteString == "about:blank" { decisionHandler(.allow); return }
        if let u = u, ["http", "https", "mailto"].contains(u.scheme?.lowercased() ?? ""), action.navigationType == .linkActivated || action.targetFrame == nil {
            UIApplication.shared.open(u)
        }
        decisionHandler(.cancel)
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let u = action.request.url, ["http", "https", "mailto"].contains(u.scheme?.lowercased() ?? "") { UIApplication.shared.open(u) }
        return nil
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        asks.removeAll()
        holding = false
    }

    // ── the page's own pop-ups (alert, confirm, prompt): only for the game in front, never left waiting ──────
    private func canShow() -> Bool { Games.front === self && presentedViewController == nil && view.window != nil }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        guard canShow() else { completionHandler(); return }
        let a = UIAlertController(title: label, message: message, preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler() })
        present(a, animated: true)
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        guard canShow() else { completionHandler(false); return }
        let a = UIAlertController(title: label, message: message, preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(false) })
        a.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(true) })
        present(a, animated: true)
    }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
        guard canShow() else { completionHandler(nil); return }
        let a = UIAlertController(title: label, message: prompt, preferredStyle: .alert)
        a.addTextField { $0.text = defaultText }
        a.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(nil) })
        a.addAction(UIAlertAction(title: "OK", style: .default) { [weak a] _ in completionHandler(a?.textFields?.first?.text ?? "") })
        present(a, animated: true)
    }

    // ── the client's menu (Android's Back) ─────────────────────────────
    @objc func showMenu() {
        guard presentedViewController == nil else { return }
        let s = UIAlertController(title: label, message: nil, preferredStyle: .actionSheet)
        if !menu.isEmpty { s.addAction(UIAlertAction(title: "Add-on commands…", style: .default) { [weak self] _ in self?.showAddonMenu() }) }
        s.addAction(UIAlertAction(title: "Reload the game", style: .default) { [weak self] _ in self?.reload() })
        s.addAction(UIAlertAction(title: "The app's home screen", style: .default) { _ in Games.showHome() })
        s.addAction(UIAlertAction(title: "Close this game", style: .destructive) { [weak self] _ in if let a = self?.acct { Games.close(a) } })
        s.addAction(UIAlertAction(title: "Back to the game", style: .cancel))
        s.popoverPresentationController?.sourceView = menuButton
        s.popoverPresentationController?.sourceRect = menuButton.bounds
        present(s, animated: true)
    }

    private func showAddonMenu() {
        let s = UIAlertController(title: "Add-on commands", message: nil, preferredStyle: .actionSheet)
        for m in menu {
            let id = m["id"] as? String ?? ""
            let cap = (m["addonName"] as? String ?? "") + ": " + (m["caption"] as? String ?? "")
            s.addAction(UIAlertAction(title: cap, style: .default) { [weak self] _ in self?.send("menu", ["id": id]) })
        }
        s.addAction(UIAlertAction(title: "Cancel", style: .cancel))
        s.popoverPresentationController?.sourceView = menuButton
        s.popoverPresentationController?.sourceRect = menuButton.bounds
        present(s, animated: true)
    }

    // ── alerts (the same shape the desktop gets: { id, name, title, body, kind, important, tag }) ───────
    private func alert(_ n: [String: Any]?) {
        guard let n = n else { return }
        let name = n["name"] as? String ?? "Add-on", title = n["title"] as? String ?? ""
        Notes.post(acct: acct, title: title.isEmpty ? name : name + ": " + title, body: n["body"] as? String ?? "")
    }

    // what the home screen's list shows
    func info() -> [String: Any] { ["acct": acct, "label": label, "keepAlive": keepAlive, "status": status] }

    // ── screen settings while this game is in front ──────────────────
    override var prefersStatusBarHidden: Bool { full }
    override var prefersHomeIndicatorAutoHidden: Bool { full }
    override var preferredScreenEdgesDeferringSystemGestures: UIRectEdge { full ? .all : [] }

    // for the self-test (debug builds): what the page says about itself
    func evaluate(_ js: String) async -> Any? {
        guard let w = web else { return nil }
        return try? await w.callAsyncJavaScript(js, arguments: [:], in: nil, contentWorld: .page)
    }
}

// (WebKit keeps its message handlers for as long as the web view lives: this one doesn't keep the game alive with it)
private final class WeakHandler: NSObject, WKScriptMessageHandler {
    weak var target: WKScriptMessageHandler?
    init(_ t: WKScriptMessageHandler) { target = t }
    func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) { target?.userContentController(c, didReceive: m) }
}
