import Capacitor
import UIKit

// The home screen: Capacitor's own web view with mobile/src in it, and the app's BCGame plugin put on its bridge.
final class BridgeViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(BCGamePlugin())
    }
}
