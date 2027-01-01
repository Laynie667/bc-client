import AVFoundation
import UIKit
import UserNotifications

// Alerts: an add-on's, or the app's own ("the saved password didn't work"). With notifications allowed they're the
// phone's own; tapping one brings that game to the front. Without, a short note at the bottom of the screen.
enum Notes {
    // (v0.22) reply: an alert you can answer from ({kind, to, host}, AppDelegate hands the answer to its game); quiet: no sound
    static let replyCategory = "bcc-chat-reply"
    static func post(acct: String, title: String, body: String, chat: Bool = false, reply: [String: Any]? = nil, quiet: Bool = false) {
        UNUserNotificationCenter.current().getNotificationSettings { s in
            DispatchQueue.main.async {
                guard s.authorizationStatus == .authorized || s.authorizationStatus == .provisional else {
                    Games.root?.toast(body.isEmpty ? title : title + ": " + body)
                    return
                }
                let c = UNMutableNotificationContent()
                c.title = title
                c.body = body
                c.sound = quiet ? nil : .default
                c.threadIdentifier = acct
                c.userInfo = ["acct": acct, "chat": chat]   // (v0.14) a chat alert opens the chat
                if let r = reply { c.userInfo["reply"] = r; c.categoryIdentifier = replyCategory }
                let id = "bcc-" + acct + "-" + String(UInt(bitPattern: title.hashValue))
                UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: id, content: c, trigger: nil))
            }
        }
    }

    static func granted(_ done: @escaping (Bool) -> Void) {
        UNUserNotificationCenter.current().getNotificationSettings { s in
            done(s.authorizationStatus == .authorized || s.authorizationStatus == .provisional)
        }
    }

    static func ask(_ done: @escaping (Bool) -> Void) {
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) { ok, _ in done(ok) }
    }
}

// Games kept connected while she's in other apps or the screen's off. An iPhone closes an app a few seconds after it
// leaves the screen unless it's playing sound, so while a game set to "Keep connected" is open and the app is away,
// the app plays silence (mixed with whatever else is playing, so her music carries on) and each kept page plays an
// inaudible tone (WebKit only keeps a page running that's playing sound). This is best effort: iOS can still close it,
// and it uses more battery. Games not set to keep connected pause the way any app does.
enum KeepAlive {
    private static var player: AVAudioPlayer?
    private static var task: UIBackgroundTaskIdentifier = .invalid

    static func away() {
        // (the phone may close the app any time from here: add-ons' storage first)
        Games.all.forEach { $0.saveGm() }
        let kept = Games.all.filter { $0.keepAlive }
        guard !kept.isEmpty else { return }
        task = UIApplication.shared.beginBackgroundTask(withName: "bcc-keep-connected") { end() }
        kept.forEach { $0.hold(true) }
        // (v0.22) away, for games kept running (the others pause)
        kept.forEach { $0.goneAway() }
        do {
            let s = AVAudioSession.sharedInstance()
            try s.setCategory(.playback, options: [.mixWithOthers])
            try s.setActive(true)
            if player == nil {
                let p = try AVAudioPlayer(data: silence())
                p.numberOfLoops = -1
                p.volume = 0
                player = p
            }
            player?.play()
            NSLog("[BCC] keeping %d game(s) connected while the app is away", kept.count)
        } catch {
            NSLog("[BCC] couldn't keep the app awake: %@", error.localizedDescription)
        }
    }

    static func back() {
        player?.stop()
        Games.all.forEach { $0.appBack() }
        end()
    }

    private static func end() {
        if task != .invalid { UIApplication.shared.endBackgroundTask(task); task = .invalid }
    }

    // one second of nothing: a plain WAV, 8 kHz, 16-bit, one channel
    private static func silence() -> Data {
        let rate: UInt32 = 8000, samples = rate
        var d = Data()
        func u32(_ v: UInt32) { var x = v.littleEndian; d.append(Data(bytes: &x, count: 4)) }
        func u16(_ v: UInt16) { var x = v.littleEndian; d.append(Data(bytes: &x, count: 2)) }
        d.append(contentsOf: Array("RIFF".utf8)); u32(36 + samples * 2)
        d.append(contentsOf: Array("WAVE".utf8))
        d.append(contentsOf: Array("fmt ".utf8)); u32(16); u16(1); u16(1); u32(rate); u32(rate * 2); u16(2); u16(16)
        d.append(contentsOf: Array("data".utf8)); u32(samples * 2)
        d.append(Data(count: Int(samples) * 2))
        return d
    }
}
