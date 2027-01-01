import UIKit
import UserNotifications

@main
final class AppDelegate: UIResponder, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        UNUserNotificationCenter.current().delegate = self
        // (v0.22) a chat alert's Reply: typed on the alert, said in the game
        let reply = UNTextInputNotificationAction(identifier: "reply", title: "Reply", options: [], textInputButtonTitle: "Send", textInputPlaceholder: "Your answer")
        UNUserNotificationCenter.current().setNotificationCategories([UNNotificationCategory(identifier: Notes.replyCategory, actions: [reply], intentIdentifiers: [], options: [])])
        // (the keychain outlives the app on an iPhone: a fresh install starts with none of an old install's passwords)
        let marker = Files.base.appendingPathComponent("installed")
        if !Files.isFile(marker) {
            Vault.clearAll()
            try? Files.write(marker, "1")
        }
        return true
    }

    func application(_ application: UIApplication, configurationForConnecting connectingSceneSession: UISceneSession, options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let c = UISceneConfiguration(name: "Default", sessionRole: connectingSceneSession.role)
        c.delegateClass = SceneDelegate.self
        return c
    }

    func application(_ application: UIApplication, supportedInterfaceOrientationsFor window: UIWindow?) -> UIInterfaceOrientationMask {
        .all
    }

    // an alert while the app's open: shown all the same
    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification, withCompletionHandler done: @escaping (UNNotificationPresentationOptions) -> Void) {
        done([.banner, .list, .sound])
    }

    // an alert tapped: that game to the front
    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler done: @escaping () -> Void) {
        let info = response.notification.request.content.userInfo
        if let r = response as? UNTextInputNotificationResponse, let acct = info["acct"] as? String, let rep = info["reply"] as? [String: Any] {
            let text = r.userText
            DispatchQueue.main.async {
                if let g = Games.root?.games[acct] { g.replyFromAlert(rep, text) }
                else { Notes.post(acct: acct, title: "That answer didn't go", body: "The game isn't open any more: open it to answer.") }
                done()
            }
            return
        }
        if let acct = info["acct"] as? String {
            let chat = info["chat"] as? Bool ?? false
            DispatchQueue.main.async { Games.show(acct); if chat { Games.root?.games[acct]?.showChat() } }
        }
        done()
    }
}
