import UIKit

// The app's one window: the home screen (Capacitor's web view, mobile/src) and every open game, stacked. The one in
// front is the one she sees; "Switch to" on the home screen brings a game forward, the game's menu goes back. An iPhone
// has no separate windows per game the way Android's recent-apps list does, so this stack stands in for it.
final class RootViewController: UIViewController {
    let home = BridgeViewController()
    private(set) var games: [String: GameController] = [:]
    private(set) var order: [String] = []
    private(set) var front: GameController?
    private let toastLabel = ToastLabel()
    private var toastTimer: Timer?

    override func viewDidLoad() {
        super.viewDidLoad()
        Games.root = self
        view.backgroundColor = .black
        embed(home)
        toastLabel.isHidden = true
        toastLabel.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(toastLabel)
        NSLayoutConstraint.activate([
            toastLabel.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            toastLabel.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -24),
            toastLabel.widthAnchor.constraint(lessThanOrEqualTo: view.widthAnchor, constant: -40),
        ])
    }

    private func embed(_ c: UIViewController) {
        addChild(c)
        c.view.frame = view.bounds
        c.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(c.view)
        c.didMove(toParent: self)
    }

    // ── games ──────────────────────────────────────────────────────
    func open(_ acct: String, reload: Bool) -> (already: Bool, error: String?) {
        if let g = games[acct] {
            if reload { g.restart() }
            show(acct)
            return (true, nil)
        }
        guard let g = GameController(acct: acct) else { return (false, "couldn't open the game: the app is missing a piece of itself (reinstall it), or the account's settings didn't read") }
        games[acct] = g
        order.append(acct)
        embed(g)
        show(acct)
        Games.changed(acct)
        return (false, nil)
    }

    func show(_ acct: String) {
        guard let g = games[acct] else { return }
        front = g
        view.bringSubviewToFront(g.view)
        arrange()
    }

    func showHome() {
        front = nil
        view.bringSubviewToFront(home.view)
        arrange()
    }

    func close(_ acct: String) {
        guard let g = games.removeValue(forKey: acct) else { return }
        order.removeAll { $0 == acct }
        g.stop()
        g.willMove(toParent: nil)
        g.view.removeFromSuperview()
        g.removeFromParent()
        if front === g { front = nil; view.bringSubviewToFront(home.view) }
        arrange()
        Games.gone(acct)
    }

    // Who's drawn: the one in front, and behind it any game set to keep running in the background (WebKit keeps a
    // covered page going at full speed). The others are hidden, and go slow the way they do on Android.
    private func arrange() {
        for g in games.values { g.view.isHidden = !(g === front || g.fullSpeed) }
        view.bringSubviewToFront(toastLabel)
        setNeedsStatusBarAppearanceUpdate()
        setNeedsUpdateOfHomeIndicatorAutoHidden()
        setNeedsUpdateOfScreenEdgesDeferringSystemGestures()
        UIApplication.shared.isIdleTimerDisabled = front?.keepOn ?? false
        setNeedsUpdateOfSupportedInterfaceOrientations()
        // (the game is twice as wide as it's tall: turned sideways when its settings say so)
        if let g = front, g.landscape, let scene = view.window?.windowScene, !scene.interfaceOrientation.isLandscape {
            scene.requestGeometryUpdate(.iOS(interfaceOrientations: .landscape)) { e in NSLog("[BCC] couldn't turn sideways: %@", e.localizedDescription) }
        }
        // (v0.22) upright, like a handheld, when its settings say so
        if let g = front, g.upright, let scene = view.window?.windowScene, scene.interfaceOrientation.isLandscape {
            scene.requestGeometryUpdate(.iOS(interfaceOrientations: .portrait)) { e in NSLog("[BCC] couldn't turn upright: %@", e.localizedDescription) }
        }
    }

    override var childForStatusBarHidden: UIViewController? { front ?? home }
    override var childForStatusBarStyle: UIViewController? { front ?? home }
    override var childForHomeIndicatorAutoHidden: UIViewController? { front }
    override var childForScreenEdgesDeferringSystemGestures: UIViewController? { front }
    override var supportedInterfaceOrientations: UIInterfaceOrientationMask {
        if let g = front, g.landscape { return .landscape }
        if let g = front, g.upright { return .portrait }
        return UIDevice.current.userInterfaceIdiom == .pad ? .all : .allButUpsideDown
    }

    // ── a short note at the bottom (when notifications are off) ──────────
    func toast(_ text: String) {
        toastLabel.text = text
        toastLabel.alpha = 0
        toastLabel.isHidden = false
        view.bringSubviewToFront(toastLabel)
        UIView.animate(withDuration: 0.2) { self.toastLabel.alpha = 1 }
        toastTimer?.invalidate()
        toastTimer = Timer.scheduledTimer(withTimeInterval: 5, repeats: false) { [weak self] _ in
            guard let self = self else { return }
            UIView.animate(withDuration: 0.3, animations: { self.toastLabel.alpha = 0 }) { _ in self.toastLabel.isHidden = true }
        }
    }
}

// What the BCGame plugin and the game windows reach the stack through (always on the main thread).
enum Games {
    static weak var root: RootViewController?
    static var listener: ((String, [String: Any]?) -> Void)?

    static var front: GameController? { root?.front }
    static var all: [GameController] { root.map { r in r.order.compactMap { r.games[$0] } } ?? [] }
    static func list() -> [[String: Any]] { all.map { $0.info() } }
    static func changed(_ acct: String) { listener?(acct, root?.games[acct]?.info()) }
    static func gone(_ acct: String) { listener?(acct, nil) }
    static func show(_ acct: String) { root?.show(acct) }
    static func showHome() { root?.showHome() }
    static func close(_ acct: String) { root?.close(acct) }
}

private final class ToastLabel: UILabel {
    override init(frame: CGRect) {
        super.init(frame: frame)
        numberOfLines = 0
        textAlignment = .center
        font = .systemFont(ofSize: 15)
        textColor = .white
        backgroundColor = UIColor(white: 0.1, alpha: 0.92)
        layer.cornerRadius = 12
        layer.masksToBounds = true
    }
    required init?(coder: NSCoder) { fatalError("not from a storyboard") }
    override func drawText(in rect: CGRect) { super.drawText(in: rect.insetBy(dx: 14, dy: 10)) }
    override var intrinsicContentSize: CGSize {
        let s = super.intrinsicContentSize
        return CGSize(width: s.width + 28, height: s.height + 20)
    }
}
