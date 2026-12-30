#if DEBUG
import UIKit
import WebKit

// The app tried for real on Apple's simulator (CI: .github/workflows/ios.yml, tools/ios-smoke.js). Debug builds only,
// and only when started with BCC_SMOKE=1. It never signs in: it adds a made-up account on the home screen, presses
// Play, waits for the official game (from the game's own site) to reach its sign-in screen, checks the client's door,
// bridge and helper are in the page and that the page's status reaches the app, then goes back to the home screen.
// Where it's got to goes in Documents/bcc-smoke-stage.txt (the workflow takes a screenshot at each), and the result in
// Documents/bcc-smoke.json.
enum Smoke {
    private static var docs: URL { FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0] }
    private static var steps: [String] = []

    static func startIfAsked() {
        guard ProcessInfo.processInfo.environment["BCC_SMOKE"] == "1" else { return }
        Task { @MainActor in
            do {
                var r = try await run()
                r["ok"] = true
                finish(r)
            } catch {
                say("FAILED: " + error.localizedDescription)
                finish(["ok": false, "why": error.localizedDescription])
            }
        }
    }

    private static func say(_ s: String) {
        NSLog("[smoke] %@", s)
        steps.append(s)
    }

    private static func stage(_ s: String) {
        say("stage: " + s)
        try? Files.write(docs.appendingPathComponent("bcc-smoke-stage.txt"), s)
    }

    private static func finish(_ r: [String: Any]) {
        var r = r
        r["steps"] = steps
        try? Files.write(docs.appendingPathComponent("bcc-smoke.json"), Files.json(r))
        stage(r["ok"] as? Bool == true ? "done" : "failed")
    }

    @MainActor private static func home(_ js: String) async throws -> Any? {
        guard let w = Games.root?.home.webView else { throw BCCError("no home screen") }
        return try await w.callAsyncJavaScript(js, arguments: [:], in: nil, contentWorld: .page)
    }

    @MainActor private static func until(_ what: String, _ secs: Double, _ check: () async -> Bool) async throws {
        let end = Date().addingTimeInterval(secs)
        while Date() < end {
            if await check() { return }
            try await Task.sleep(nanoseconds: 1_000_000_000)
        }
        throw BCCError("timed out waiting for " + what)
    }

    @MainActor private static func run() async throws -> [String: Any] {
        stage("starting")
        try await until("the home screen to draw", 60) { (try? await home("return !!document.querySelector('main .card')")) as? Bool == true }
        let info = try await home("return await window.Capacitor.Plugins.BCGame.info()")
        say("phone: " + Files.json(info ?? [String: Any]()))
        stage("home")
        try await Task.sleep(nanoseconds: 2_000_000_000)

        // a made-up account, no password, nothing switched on: the game only opens to its sign-in screen
        _ = try await home("""
            const wait = (ms) => new Promise((r) => setTimeout(r, ms));
            document.querySelector("main .card button.main").click(); await wait(500);
            const ins = document.querySelectorAll("#sheet input[type=text]");
            ins[0].value = "Smoke test"; ins[1].value = "";
            [...document.querySelectorAll("#sheet button")].find((b) => /Add this account/.test(b.textContent)).click(); await wait(800);
            return true;
            """)
        try await until("the account's Play button", 15) {
            (try? await home(##"return document.querySelector("#sheet").hidden && [...document.querySelectorAll("main .card button.main")].some((b) => b.textContent === "Play")"##)) as? Bool == true
        }
        stage("account")
        _ = try await home(#"const b = [...document.querySelectorAll("main .card button.main")].find((x) => x.textContent === "Play"); if (b) b.click(); return !!b;"#)
        say("Play pressed")

        var game: GameController?
        try await until("the game window", 60) {
            game = Games.all.first
            return game != nil
        }
        say("game window open")
        var st: [String: Any] = [:]
        try await until("the game's sign-in screen", 150) {
            guard let g = game,
                  let r = await g.evaluate("return { screen: String(window.CurrentScreen || ''), ver: String(window.GameVersion || ''), door: !!window.bccNative, bridge: !!window.__bcc, helper: !!window.__bccAgent, url: String(location.href) }") as? [String: Any]
            else { return false }
            st = r
            return (r["screen"] as? String) == "Login" && !((r["ver"] as? String) ?? "").isEmpty
        }
        say("in the game: " + Files.json(st))
        guard st["door"] as? Bool == true, st["bridge"] as? Bool == true, st["helper"] as? Bool == true else {
            throw BCCError("the client's door, bridge or helper isn't in the game's page")
        }
        // the bridge works both ways: the page's status has reached the app
        try await until("the game's status in the app", 30) { (game?.status["screen"] as? String) == "Login" }
        say("status reached the app: " + Files.json(game?.status ?? [:]))
        stage("game")

        // (v0.14) the chat over the game: its page is up, and two chat servers inside it join over a real direct
        // connection (the self-test); then it's shown over the game, and hidden again
        var chatSt: [String: Any] = [:]
        try await until("the chat page to start", 30) {
            guard let g = game, let r = await g.evaluateChat("return window.__bccChatState ? window.__bccChatState() : null") as? [String: Any] else { return false }
            chatSt = r
            return r["panel"] as? Bool == true
        }
        say("chat page: " + Files.json(chatSt))
        guard let selfTest = await game?.chatSelfTest() as? [String: Any] else { throw BCCError("the chat's self-test didn't answer") }
        say("chat self-test: " + Files.json(selfTest))
        guard selfTest["ok"] as? Bool == true else { throw BCCError("the chat's self-test failed: " + Files.json(selfTest)) }
        game?.showChat()
        try await until("the chat shown", 10) { (await game?.evaluateChat("return window.__bccChatState().shown")) as? Bool == true }
        stage("chat")
        try await Task.sleep(nanoseconds: 2_000_000_000)
        game?.hideChat()
        try await Task.sleep(nanoseconds: 1_000_000_000)

        var storage = "shared with every account (iOS 16)"
        if #available(iOS 17.0, *), let id = game?.web?.configuration.websiteDataStore.identifier {
            storage = "its own (" + String(id.uuidString.prefix(8)) + "…)"
        }
        say("storage: " + storage)
        let listed = try await home("const r = await window.Capacitor.Plugins.BCGame.list(); return r.games.length")
        say("games the home screen lists: " + String(describing: listed ?? "?"))
        try await Task.sleep(nanoseconds: 3_000_000_000)

        Games.showHome()
        try await Task.sleep(nanoseconds: 2_000_000_000)
        stage("home-again")
        try await Task.sleep(nanoseconds: 2_000_000_000)
        return ["info": info ?? [String: Any](), "game": st, "storage": storage, "listed": listed ?? 0]
    }
}
#endif
