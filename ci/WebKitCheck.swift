// A tiny app that loads the console in a WKWebView through mTLS, then prints what worked.
// It answers certificate challenges the way react-native-webview does.
import UIKit
import WebKit

@main
class AppDelegate: UIResponder, UIApplicationDelegate, WKNavigationDelegate {
  var window: UIWindow?
  var webView: WKWebView!
  var identity: ClientIdentity!
  var hasCertificate = false
  var script = ""
  var challenges = 0
  let env = ProcessInfo.processInfo.environment

  func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
    do {
      identity = try ClientIdentity(p12: Data(contentsOf: URL(fileURLWithPath: env["CHECK_P12"]!)), password: "nanokvm-remote")
      do {
        _ = try ClientIdentity(p12: Data(contentsOf: URL(fileURLWithPath: env["CHECK_BLANK_P12"]!)), password: "")
        print("CHECK blank password, original file: accepted by iOS")
      } catch {
        print("CHECK blank password, original file: rejected by iOS, \(error)")
      }
      script = try String(contentsOfFile: env["CHECK_SCRIPT"]!, encoding: .utf8)
      window = UIWindow(frame: UIScreen.main.bounds)
      openWebView()
    } catch {
      print("CHECK error \(error)")
    }
    Timer.scheduledTimer(withTimeInterval: 2, repeats: true) { _ in self.report() }
    return true
  }

  func openWebView() {
    let configuration = WKWebViewConfiguration()
    configuration.userContentController.addUserScript(
      WKUserScript(source: script, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    webView = WKWebView(frame: UIScreen.main.bounds, configuration: configuration)
    webView.navigationDelegate = self
    let controller = UIViewController()
    controller.view = webView
    window?.rootViewController = controller
    window?.makeKeyAndVisible()
    webView.load(URLRequest(url: URL(string: env["CHECK_URL"]!)!))
  }

  func webView(_ webView: WKWebView, didReceive challenge: URLAuthenticationChallenge,
               completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
    if challenge.protectionSpace.authenticationMethod == NSURLAuthenticationMethodClientCertificate {
      challenges += 1
      completionHandler(.useCredential, hasCertificate ? identity.credential : nil)
    } else {
      completionHandler(.performDefaultHandling, nil)
    }
  }

  func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
    print("CHECK navigation failed: \(error.localizedDescription)")
    // Like someone who connects first and adds the certificate after the error.
    if !hasCertificate {
      hasCertificate = true
      print("CHECK adding the certificate")
      openWebView()
    }
  }

  func report() {
    let state = """
    JSON.stringify({ secure: isSecureContext, webCodecs: 'VideoDecoder' in window,
      media: document.querySelector('.media')?.tagName, width: document.querySelector('canvas.media')?.width,
      status: document.querySelector('.status')?.textContent, page: document.querySelector('.page')?.textContent,
      stock: !!window.stockScriptRan })
    """
    webView.evaluateJavaScript(state) { value, error in
      print("CHECK certificate challenges=\(self.challenges) \(value ?? error ?? "nothing")")
      fflush(stdout)
    }
  }
}
