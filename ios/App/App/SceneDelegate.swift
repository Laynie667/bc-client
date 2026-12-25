import UIKit

// The app's window: the home screen and the games, stacked (RootViewController).
final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let ws = scene as? UIWindowScene else { return }
        let w = UIWindow(windowScene: ws)
        w.backgroundColor = .black
        w.rootViewController = RootViewController()
        w.makeKeyAndVisible()
        window = w
        #if DEBUG
        Smoke.startIfAsked()
        #endif
    }

    func sceneDidEnterBackground(_ scene: UIScene) { KeepAlive.away() }

    func sceneWillEnterForeground(_ scene: UIScene) { KeepAlive.back() }
}
